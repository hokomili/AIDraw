import { DrawingColors } from './components/DrawingColors';
import { CommandMenu, type StudioCommand } from './components/CommandMenu';
import { OptionsStrip, ToolOptionsProvider, ToolOptionsSlot } from './components/ToolOptions';
import { Frame, Maximize, PanelRight, Pen, Scan, VectorSquare } from 'lucide-react';
import { mapObjectSelectionLayer, resolveMapObjectSelection, mapObjectSelectionRemovedByDeletion } from '../common/map-object-selection';
import { planPaletteCycleEdit, type PaletteCycleEditSource } from "../common/palette-cycle-edit";
import { createPaletteCycleDraft, reviewPaletteCycleDraft, type PaletteCycleDraft } from "./palette-cycle-draft";
import { usePointerState } from "./canvas/use-pointer-state";
import { createSelectedMapObject, type MapObjectCreationLifetime } from "./map-object-creation";
import { useMapObjectCreationFocus } from "./use-map-object-creation-focus";
import { usePixelLayerCreation } from "./use-pixel-layer-creation";
import { useCheckpointActions } from "./use-checkpoint-actions";
import { useInterchangeReports } from "./use-interchange-reports";
import { useEngineControls } from "./use-engine-controls";
import { useActivityActions } from "./use-activity-actions";
import { useJobApproval } from "./use-job-approval";
import { useSourceDrag } from "./use-source-drag";
import { useLayerListFocus, useRowListFocus } from "./use-layer-list-focus";
import { useMapObjectDeletionFocus } from "./use-map-object-deletion-focus";
import { useSpriteResizeFocus } from "./use-sprite-resize-focus";
import { useImportedBrushChoice } from "./use-imported-brush-choice";
import { useRetiredInputFocus } from "./use-retired-input-focus";
import { useWangColorDeletionFocus } from "./use-wang-color-deletion-focus";
import { usePaletteCycleDeletionFocus } from "./use-palette-cycle-deletion-focus";
import { useCollisionDeletionFocus } from "./use-collision-deletion-focus";
import { applyPaletteSelectionEdit } from "./palette-selection-action";
import { paletteSelectionIndex } from "../common/palette-selection-index";
import { colorWithRgb, paletteAlphaByte, paletteColorWithAlpha, paletteColorWithRgb } from "../common/palette-color";
import { colorWithOpacity } from "../common/color";
import { applyPixelDeletionSelection } from "./pixel-deletion-selection";
import { planIllustrationObjectDuplicate } from "../common/illustration-duplicate";
import { illustrationObjectDeletionOrder } from "../common/illustration-deletion";
import { planIllustrationObjectSiblingMoves } from "../common/illustration-object-order";
import { isMapCanvasTool } from "./map-tool-availability";
import { CopyTextButton } from './components/CopyTextButton';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ComponentType,
  type RefObject,
} from "react";
import {
  ArrowDown,
  ArrowUp,
  Bot,
  Brush,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Circle,
  Crop,
  Copy,
  Download,
  Eraser,
  FilePlus2,
  FolderOpen,
  Grid3X3,
  Hand,
  Image,
  Keyboard,
  Eye,
  EyeOff,
  Lasso,
  Layers3,
  ListTree,
  LocateFixed,
  Lock,
  Minus,
  Moon,
  MousePointer2,
  OctagonX,
  PaintBucket,
  Palette,
  PenTool,
  Pencil,
  Play,
  Pipette,
  Redo2,
  Repeat2,
  Save,
  Search,
  Shapes,
  Sparkles,
  Square,
  Stamp,
  Star,
  SunMedium,
  Type,
  Undo2,
  Unlock,
  Upload,
  WandSparkles,
  Trash2,
  X,
  ZoomIn,
} from "lucide-react";
import type {
  AIDrawDocument,
  AsyncJob,
  CanvasOperation,
  IllustrationDocument,
  IllustrationLayer,
  IllustrationObject,
  MapObject,
  PaintStyle,
  PixelDocument,
  PaletteCycle,
  PixelLayer,
  PixelSprite,
  PixelTileset,
  RasterBrushPreset,
  TextObject,
  TileMapObject,
  TileObjectAlignment,
  TilemapLayer,
  WangSet,
} from "@aidraw/core";
import {
  CanvasOperationSchema,
  HUMAN_ACTOR,
  IDENTITY_TRANSFORM,
  MAX_ILLUSTRATION_TEXT_LENGTH,
  MAX_TILEMAP_LAYER_OFFSET,
  MAX_TILESET_DRAWING_OFFSET,
  applyTextStyleRange,
  countPaletteIndexUsage,
  createId,
  createPixelSprite,
  createPixelTilemap,
  createPixelTileset,
  decodeTiledGid,
  generatedEntityName,
  illustrationAtTime,
  nextTilesetFirstGid,
  nowIso,
  materializePixelCelDependents,
  pixelAnimationTagSpans,
  planLayerTreeMove,
  resolveTilesetForGid,
  resizePixelSpriteCanvas,
  replaceStyledText,
  replaceAndDeletePaletteIndexOperations,
  resolveRasterBrushPreset,
  textStyleAt,
} from "@aidraw/core";
import { packPixelLinks, pixelLinkHealth } from "../common/pixel-links";
import { compactNativePixelLayerDeletion } from "../common/pixel-layer-delete";
import { ForegroundColorInput } from "./components/ForegroundColorInput";
import type { PaletteImportMode } from "../common/palette-interchange";
import {
  commitOrderedDitherPhaseDraft,
  createOrderedDitherPhaseDraft,
  orderedDitherConfigurationsEqual,
  reconcileOrderedDitherPhaseDraft,
  withAppliedOrderedDitherPreset,
  withOrderedDitherPhaseDraftText,
  withOrderedDitherConfiguration,
  withSavedOrderedDitherPreset,
  withoutOrderedDitherPreset,
  type OrderedDitherConfiguration,
  type OrderedDitherPhaseDraft,
} from "../common/ordered-dither-preferences";
import { approximateLocalObjectBounds } from "../common/illustration-geometry";
import { createIllustrationSelectionEligibility } from "../common/illustration-selection-eligibility";
import { buildPolishedGoldMaterial } from "../common/material-presets";
import { inspectPathNodes, setPathClosed, splitPathAtNode } from "../common/path-nodes";
import { convertPathArcsToCubics } from "../common/path-conversion";
import { joinPathObjects } from "../common/path-topology";
import { alignIllustrationObjects, distributeIllustrationObjects, type AlignmentTarget, type DistributionMode } from "../common/alignment";
import { actorClientLabel, actorIdentityLabel } from "../common/actor-identity";
import { interchangeFidelityCodeLabel } from "../common/interchange-fidelity";
import { AGENT_CLIENTS, type AgentClientSetupResult } from "../common/agent-clients";
import { cropImageToAspect, resetImageCrop } from "../common/image-crop";
import { BrushLibraryDialog } from "./components/BrushLibraryDialog";
import { ScopedCustomPropertyEditor } from "./components/ScopedCustomPropertyEditor";
import { MapPropertyEditor } from "./components/MapPropertyEditor";
import { MapObjectPropertyEditor } from "./components/MapObjectPropertyEditor";
import { ConfirmedNumberInput } from "./components/ConfirmedNumberInput";
import { ConfirmedTextInput } from "./components/ConfirmedTextInput";
import { DitherPresetDialog, OrderedDitherPhaseInput } from "./components/DitherPresetDialog";
import { ImageCropFields } from "./components/ImageCropFields";
import { InspectorNumberInput } from "./components/InspectorNumberInput";
import { MapSetupDisclosure } from "./components/MapSetupDisclosure";
import { PaletteControls, PALETTE_USAGE_REVIEW_LIMIT } from "./components/PaletteControls";
import { PaletteAlphaInput } from "./components/PaletteAlphaInput";
import type { FieldCommit } from "./use-confirmed-field-draft";
import {
  PixelCanvasSizeEditor,
  PixelCreationSizeReview,
  TilemapStorageChoice,
} from "./components/PixelProjectSizing";
import { pixelCanvasSizeEditorKey, pixelDimension } from "./pixel-project-sizing";
import { useDialogFocusReturn } from "./use-dialog-focus-return";
import { flattenLayerTree, layerSiblingMoveIndex, layerTreeDescendants } from "../common/layer-tree";
import { assignWangTile, deleteWangColor, deleteWangSet, upsertWangColor, upsertWangSet } from "../common/wang-authoring";
import { planImageCollectionWangMutation } from "../common/wang-terrain-authoring";
import { TILE_VARIANT_GROUP_PROPERTY, tileVariantCandidates, tileVariantGroup } from "../common/tile-variants";
import {
  appendImageCollectionSource,
  createImageCollectionTileset,
  imageCollectionAuthoringGuardError,
  imageCollectionSourceDependencyGuards,
  imageCollectionTileIds,
  removeUnusedImageCollectionSource,
  replaceImageCollectionSource,
  replaceImageCollectionTileMetadata,
  type ImageCollectionTileMetadataPatch,
} from "../common/image-collection-authoring";
import { planImageCollectionTileIdMove } from "../common/image-collection-tile-move";
import { resolveTilesetTileSource } from "../common/tile-animation";
import type {
  BatchDocumentResult,
  CheckpointComparisonResult,
  DocumentCheckpointSummary,
  DocumentTab,
  DocumentPreset,
  InterchangeReport,
  NewDocumentKind,
  NewDocumentOptions,
  PixelLinkAction,
  SpriteSheetSelection,
} from "../common/contracts";
import type { SpriteSheetSliceOptions } from "../common/sprite-sheet";
import { newDocumentConfigurationsMatch, newDocumentPresetDraft, prepareNewDocumentOptions, type NewDocumentDraft } from "./new-document-draft";
import { prepareSpriteSheetDraft, type SpriteSheetNumberDrafts, type SpriteSheetNumberKey } from "./sprite-sheet-draft";
import { IllustrationCanvas } from "./canvas/IllustrationCanvas";
import { PixelCanvas } from "./canvas/PixelCanvas";
import { useEditorStore, type EditorTool } from "./store";
import { EditorDialog } from "./components/EditorDialog";
import { CollisionShapeManager } from "./components/CollisionShapeManager";
import { CollisionShapeEditor } from "./components/CollisionShapeEditor";
import { CollisionPointEditor } from "./components/CollisionPointEditor";
import { IllustrationAnimationPanel } from "./components/IllustrationAnimationPanel";
import { TileAnimationEditor } from "./components/TileAnimationEditor";
import { TilesetTileBrowser } from "./components/TilesetTileBrowser";
import { InlineObjectNameEditor } from "./components/InlineObjectNameEditor";
import { PixelAssetChooser } from "./components/PixelAssetChooser";
import { TilesetSliceEditor } from "./components/TilesetSliceEditor";
import { TileVariantPreview } from "./components/TileVariantPreview";
import { WangSignatureEditor } from "./components/WangSignatureEditor";
import { WangTerrainSetEditor, WangTerrainSetList } from "./components/WangTerrainManager";
import { withWangSignatureSlot, type WangSignatureSlotIndex } from "./wang-signature";
import { TileMapObjectInspector } from "./components/TileMapObjectInspector";
import { ImageCollectionSourceDialog } from "./components/ImageCollectionSourceDialog";
import { ImageCollectionTileMoveDialog } from "./components/ImageCollectionTileMoveDialog";
import {
  createImageCollectionSourceOpening,
  imageCollectionSourceOpeningGuardError,
  type ImageCollectionSourceOpening,
} from "./image-collection-source-opening";
import {
  createImageCollectionTileMoveOpening,
  imageCollectionTileMoveOpeningGuardError,
  imageCollectionTileMoveReviewsMatch,
  reviewImageCollectionTileMove,
  type ImageCollectionTileMoveOpening,
  type ImageCollectionTileMoveReview,
} from "./image-collection-tile-move-opening";
import { ShortcutReferenceDialog } from "./components/ShortcutReferenceDialog";
import { InspectorLayoutControls } from "./components/InspectorLayoutControls";
import { documentTabFocusIndex } from "./document-tabs";
import { menuFocusIndex, menuTypeahead, type MenuTypeaheadState } from "./popover-navigation";
import { resolveScopedAnimationTagId, type ScopedAnimationTagSelection } from "./animation-tag-timeline";
import { shortcutHelpRequested, toolRailFocusIndex } from "./shortcuts";
import { createIllustrationClipboardActions } from "./illustration-clipboard";
import { createIllustrationDeleteActions } from "./illustration-delete";
import { useIllustrationSelectionEdit } from "./illustration-selection-edit";
import {
  shortcutActionForEvent,
  shortcutActionIdForTool,
  shortcutActionsForMode,
  shortcutAriaKeyShortcuts,
  shortcutChordForAction,
  shortcutChordLabel,
} from "../common/shortcut-preferences";
import { requireWritableTileObject, TILE_OBJECT_ALIGNMENT_OPTIONS } from "../common/tile-object-authoring";
import { mapObjectLayerWriteError } from "./map-object-editing";
import { mapObjectReplacementOperation } from "../common/map-object-replacement";
import { mapPropertyReplacementOperation } from "../common/map-property-replacement";
import { mapGeometryReplacementOperation } from "../common/map-geometry-replacement";
import { mapModeReplacementOperation } from "../common/map-mode-replacement";
import { tilesetAnimationReplacementOperation } from "../common/tileset-animation-replacement";
import { tilesetTileMetadataReplacementOperation } from "../common/tileset-tile-metadata-replacement";
import { tilesetWangReplacementOperation } from "../common/tileset-wang-replacement";
import { MapObjectTypeSelect } from "./components/MapObjectTypeSelect";
import {
  MAX_INSPECTOR_EXPANDED_WIDTH,
  effectiveInspectorWidth,
  resetInspectorLayoutPreferences,
} from "../common/workspace-layout";

type Icon = ComponentType<{ size?: number; strokeWidth?: number }>;

interface ToolDefinition {
  id: EditorTool;
  label: string;
  icon: Icon;
}

const TOOL_ICONS: Record<EditorTool, Icon> = {
  select: MousePointer2,
  lasso: Lasso,
  hand: Hand,
  zoom: ZoomIn,
  pen: Pen,
  pencil: Pencil,
  bezier: PenTool,
  node: VectorSquare,
  brush: Brush,
  eraser: Eraser,
  line: Minus,
  rectangle: Square,
  ellipse: Circle,
  polygon: Shapes,
  star: Star,
  gradient: Palette,
  crop: Crop,
  text: Type,
  eyedropper: Pipette,
  fill: PaintBucket,
  replace: Palette,
  wand: WandSparkles,
  stamp: Stamp,
  terrain: Shapes,
  "tile-object": Layers3,
  dither: Grid3X3,
  lighten: SunMedium,
  darken: Moon,
};

function toolDefinitions(mode: "illustration" | "pixel"): ToolDefinition[] {
  return shortcutActionsForMode(mode).flatMap((action) => {
    if (action.kind !== "tool" || !("toolId" in action)) return [];
    const id = action.toolId as EditorTool;
    return [{ id, label: action.label, icon: TOOL_ICONS[id] }];
  });
}

const COMMON_TOOL_COUNT = 4;
const illustrationTools = toolDefinitions("illustration");
const pixelTools = toolDefinitions("pixel");
const spriteTools = pixelTools.filter(tool => tool.id !== "terrain" && tool.id !== "tile-object");
const mapTools = pixelTools.filter(tool => isMapCanvasTool(tool.id));
function toolsFor(document: AIDrawDocument) {
  if (document.kind === "illustration") return illustrationTools;
  return document.pixelAssets[document.activeAssetId]?.type === "tilemap" ? mapTools : spriteTools;
}

function ModalShell({
  title,
  description,
  onClose,
  className = "",
  children,
}: {
  title: string;
  description?: string;
  onClose: () => void;
  className?: string;
  children: React.ReactNode;
}) {
  const surfaceRef = useRef<HTMLElement>(null);
  const dialogId = useId();
  const titleId = `${dialogId}-title`;
  const descriptionId = `${dialogId}-description`;
  useDialogFocusReturn(surfaceRef);
  useEffect(() => {
    const focusableSelector = 'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], [contenteditable="true"], [tabindex]:not([tabindex="-1"])';
    const focusableElements = () => [...(surfaceRef.current?.querySelectorAll<HTMLElement>(focusableSelector) ?? [])].filter((element) => element.offsetParent !== null);
    const focusFrame = window.requestAnimationFrame(() => {
      if (!surfaceRef.current?.contains(document.activeElement)) focusableElements()[0]?.focus();
    });
    return () => window.cancelAnimationFrame(focusFrame);
  }, [surfaceRef]);

  useEffect(() => {
    let active = true;
    const focusableSelector = 'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], [contenteditable="true"], [tabindex]:not([tabindex="-1"])';
    const focusableElements = () => [...(surfaceRef.current?.querySelectorAll<HTMLElement>(focusableSelector) ?? [])].filter((element) => element.offsetParent !== null);
    const onKeyDown = (event: KeyboardEvent) => {
      if (!active || event.defaultPrevented || event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return;
      if (!surfaceRef.current) return;
      if (event.key === "Escape" && !event.shiftKey) {
        event.preventDefault(); event.stopPropagation();
        onClose();
        return;
      }
      if (event.key !== "Tab") return;
      const focusable = focusableElements();
      if (!focusable.length) { event.preventDefault(); event.stopPropagation(); surfaceRef.current.focus(); return; }
      const first = focusable[0];
      const last = focusable.at(-1)!;
      if (!surfaceRef.current.contains(document.activeElement)) {
        event.preventDefault(); event.stopPropagation();
        (event.shiftKey ? last : first).focus();
      } else if (event.shiftKey && document.activeElement === first) {
        event.preventDefault(); event.stopPropagation();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault(); event.stopPropagation();
        first.focus();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      active = false;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [onClose]);

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) {
          event.preventDefault();
          onClose();
        }
      }}
    >
      <section
        ref={surfaceRef}
        className={`modal-surface ${className}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descriptionId : undefined}
        tabIndex={-1}
      >
        <header className="modal-header">
          <div>
            <strong id={titleId}>{title}</strong>
            {description && <p id={descriptionId}>{description}</p>}
          </div>
          <button
            type="button"
            className="modal-close"
            title="Close"
            aria-label="Close dialog"
            onClick={onClose}
          >
            <X size={17} />
          </button>
        </header>
        {children}
      </section>
    </div>
  );
}

const newDocumentDefinitions: Array<{
  kind: NewDocumentKind;
  label: string;
  description: string;
  icon: Icon;
  tone: string;
  width: number;
  height: number;
}> = [
  {
    kind: "illustration",
    label: "Illustration",
    description: "Vector objects and tiled paint layers",
    icon: PenTool,
    tone: "illustration",
    width: 1920,
    height: 1080,
  },
  {
    kind: "sprite",
    label: "Pixel Sprite",
    description: "Indexed artwork with layered animation",
    icon: Grid3X3,
    tone: "pixel",
    width: 64,
    height: 64,
  },
  {
    kind: "tilemap",
    label: "Pixel Tilemap",
    description: "Finite or sparse-infinite game maps",
    icon: Shapes,
    tone: "tile",
    width: 64,
    height: 64,
  },
  {
    kind: "project",
    label: "Pixel Project",
    description: "Sprites, tilesets, maps, and shared palettes",
    icon: Layers3,
    tone: "project",
    width: 64,
    height: 64,
  },
];

const documentPresets: Record<
  NewDocumentKind,
  Array<{ label: string; width: number; height: number }>
> = {
  illustration: [
    { label: "HD", width: 1920, height: 1080 },
    { label: "Square", width: 1080, height: 1080 },
    { label: "Portrait", width: 1080, height: 1920 },
  ],
  sprite: [
    { label: "16 px", width: 16, height: 16 },
    { label: "32 px", width: 32, height: 32 },
    { label: "64 px", width: 64, height: 64 },
  ],
  tilemap: [
    { label: "32 tiles", width: 32, height: 32 },
    { label: "64 tiles", width: 64, height: 64 },
    { label: "128 tiles", width: 128, height: 128 },
  ],
  project: [
    { label: "16 px", width: 16, height: 16 },
    { label: "32 px", width: 32, height: 32 },
    { label: "64 px", width: 64, height: 64 },
  ],
};

function NewDocumentDialog({
  onClose,
  initialKind = "illustration",
}: {
  onClose: () => void;
  initialKind?: NewDocumentKind;
}) {
  const newDocument = useEditorStore((state) => state.newDocument);
  const notify = useEditorStore((state) => state.notify);
  const initialDefinition = newDocumentDefinitions.find(
    (entry) => entry.kind === initialKind,
  )!;
  const [draft, setDraft, draftRef] = usePointerState<NewDocumentDraft>({
    kind: initialKind, name: "", width: String(initialDefinition.width), height: String(initialDefinition.height),
    backgroundMode: "solid", backgroundColor: "#fffdf7", orientation: "orthogonal", infinite: false,
    tileWidth: "16", tileHeight: "16", presetName: "",
  });
  const { kind, name, width, height, backgroundMode, backgroundColor, orientation, infinite, tileWidth, tileHeight, presetName } = draft;
  const [creating, setCreating] = useState(false);
  const [customPresets, setCustomPresets, customPresetsRef] = usePointerState<DocumentPreset[]>([]);
  const [savingPreset, setSavingPreset] = useState(false);
  const [deletingPreset, setDeletingPreset] = useState(false);
  const dialogActions = useRef({ open: true, pending: false });
  const changedPresetIds = useRef(new Set<string>());
  type NativeDraftFieldKey = "name" | "width" | "height" | "tileWidth" | "tileHeight" | "orientation" | "presetName";
  const nativeDraftSourcesRef = useRef<Partial<Record<NativeDraftFieldKey, { source: HTMLInputElement | HTMLSelectElement; lease: object }>>>({});
  const draftFieldLease = {};
  const bindDraftField = (key: NativeDraftFieldKey) => (source: HTMLInputElement | HTMLSelectElement | null) => { if (source) nativeDraftSourcesRef.current[key] = { source, lease: draftFieldLease }; else if (nativeDraftSourcesRef.current[key]?.lease === draftFieldLease) nativeDraftSourcesRef.current[key] = undefined; };
  const ownsDraftField = (key: NativeDraftFieldKey, source: HTMLInputElement | HTMLSelectElement) => source.isConnected && nativeDraftSourcesRef.current[key]?.source === source && nativeDraftSourcesRef.current[key]?.lease === draftFieldLease;
  const busy = creating || savingPreset || deletingPreset;
  const definition = newDocumentDefinitions.find(
    (entry) => entry.kind === kind,
  )!;

  useLayoutEffect(() => {
    const actions = dialogActions.current;
    actions.open = true;
    return () => { actions.open = false; };
  }, []);

  const mergeLoadedPresets = useCallback((presets: DocumentPreset[]) => {
    setCustomPresets((current) => [
      ...presets.filter((preset) => !changedPresetIds.current.has(preset.id) && !current.some((entry) => entry.id === preset.id)),
      ...current,
    ]);
  }, [setCustomPresets]);

  useEffect(() => {
    let active = true;
    void window.aidraw.listDocumentPresets().then((presets) => {
      if (active && dialogActions.current.open) mergeLoadedPresets(presets);
    }).catch(() => {
      if (active && dialogActions.current.open) notify("Custom document presets could not be loaded.", "warning");
    });
    return () => { active = false; };
  }, [notify, mergeLoadedPresets]);

  const setDraftField = <K extends keyof NewDocumentDraft>(key: K, value: NewDocumentDraft[K] | ((current: NewDocumentDraft[K]) => NewDocumentDraft[K])) => {
    if (!dialogActions.current.open || dialogActions.current.pending) return;
    setDraft((current) => ({ ...current, [key]: typeof value === "function" ? value(current[key]) : value }));
  };

  const chooseKind = (next: NewDocumentKind) => {
    if (!dialogActions.current.open || dialogActions.current.pending || draftRef.current.kind === next) return;
    const defaults = newDocumentDefinitions.find(
      (entry) => entry.kind === next,
    )!;
    setDraftField("kind", next);
    setDraftField("width", String(defaults.width));
    setDraftField("height", String(defaults.height));
  };

  const handleKindKeys = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (!dialogActions.current.open || dialogActions.current.pending || event.defaultPrevented || event.nativeEvent.isComposing || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
    const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button[role="radio"]')];
    const index = buttons.findIndex((button) => button === event.target || button.contains(event.target as Node));
    if (index < 0) return;
    const key = event.key === "ArrowRight" ? "ArrowDown" : event.key === "ArrowLeft" ? "ArrowUp" : event.key;
    const next = menuFocusIndex(key, index, buttons.length);
    if (next === undefined || !newDocumentDefinitions[next]) return;
    event.preventDefault(); event.stopPropagation();
    chooseKind(newDocumentDefinitions[next].kind); buttons[next].focus();
  };

  const configuration = prepareNewDocumentOptions(draft);
  const creation = prepareNewDocumentOptions(draft, true);
  const configuredOptions = (includeName = false): NewDocumentOptions | undefined => prepareNewDocumentOptions(draftRef.current, includeName).options;

  const applyPreset = (preset: DocumentPreset) => {
    if (!dialogActions.current.open || dialogActions.current.pending || customPresetsRef.current.find((entry) => entry.id === preset.id) !== preset) return;
    const current = draftRef.current;
    const defaults = newDocumentDefinitions.find((entry) => entry.kind === current.kind)!;
    const next = newDocumentPresetDraft(current, preset, defaults);
    if (next) setDraft(next);
  };

  const savePreset = async () => {
    if (!dialogActions.current.open || dialogActions.current.pending) return;
    const presetName = draftRef.current.presetName.trim(); const options = configuredOptions();
    if (!presetName || presetName.length > 80 || !options) return;
    dialogActions.current.pending = true;
    setSavingPreset(true);
    try {
      const preset = await window.aidraw.saveDocumentPreset({ name: presetName, options });
      if (!dialogActions.current.open) return;
      changedPresetIds.current.add(preset.id);
      setCustomPresets((current) => [...current.filter((entry) => entry.id !== preset.id), preset]);
      setDraft((current) => ({ ...current, presetName: "" }));
      notify(`Saved document preset “${preset.name}”.`, "success");
    } catch {
      if (dialogActions.current.open) notify("Preset saving could not be confirmed. Check the preset list before trying again.", "warning");
    } finally {
      dialogActions.current.pending = false;
      if (dialogActions.current.open) setSavingPreset(false);
    }
  };

  const deletePreset = async (id: string) => {
    if (!dialogActions.current.open || dialogActions.current.pending) return;
    dialogActions.current.pending = true;
    setDeletingPreset(true);
    try {
      const { deleted } = await window.aidraw.deleteDocumentPreset(id);
      if (!dialogActions.current.open || !deleted) return;
      changedPresetIds.current.add(id);
      setCustomPresets((current) => current.filter((entry) => entry.id !== id));
    } catch {
      if (dialogActions.current.open) notify("Preset deletion could not be confirmed. Check the preset list before trying again.", "warning");
    } finally {
      dialogActions.current.pending = false;
      if (dialogActions.current.open) setDeletingPreset(false);
    }
  };

  const close = (event?: React.MouseEvent<HTMLButtonElement>) => {
    if (event?.defaultPrevented) return;
    if (!dialogActions.current.open) return;
    dialogActions.current.open = false;
    onClose();
  };

  const holdPendingFields = (event: React.SyntheticEvent) => {
    if (dialogActions.current.open && !dialogActions.current.pending) return;
    event.preventDefault();
    event.stopPropagation();
  };

  const create = async (event: React.FormEvent<HTMLFormElement>) => {
    if (event.defaultPrevented) return;
    event.preventDefault();
    if (!dialogActions.current.open || dialogActions.current.pending) return;
    const options = configuredOptions(true);
    if (!options) return;
    dialogActions.current.pending = true;
    setCreating(true);
    try {
      await newDocument(options);
      if (dialogActions.current.open) close();
    } catch {
      if (dialogActions.current.open) notify("Document creation could not be confirmed. Check the workspace before trying again.", "warning");
    } finally {
      dialogActions.current.pending = false;
      if (dialogActions.current.open) setCreating(false);
    }
  };

  return (
    <ModalShell
      title="New document"
      description="Choose a workspace and canvas size."
      onClose={close}
      className="new-document-dialog"
    >
      <form noValidate onSubmit={(event) => void create(event)}>
        <fieldset className="new-document-fields" disabled={busy} aria-busy={busy} onClickCapture={holdPendingFields} onChangeCapture={holdPendingFields} onBlurCapture={holdPendingFields}>
        <div className="new-document-body">
          <div
            className="new-document-kind-grid"
            role="radiogroup"
            aria-label="Document type"
            aria-keyshortcuts="ArrowUp ArrowDown ArrowLeft ArrowRight Home End"
            onKeyDown={handleKindKeys}
          >
            {newDocumentDefinitions.map((entry) => {
              const KindIcon = entry.icon;
              return (
                <button
                  type="button"
                  role="radio"
                  aria-checked={kind === entry.kind}
                  tabIndex={kind === entry.kind ? 0 : -1}
                  className={`new-document-kind ${kind === entry.kind ? "is-selected" : ""}`}
                  key={entry.kind}
                  onClick={(event) => { if (event?.defaultPrevented) return; return chooseKind(entry.kind); }}
                >
                  <span className={`new-doc-icon ${entry.tone}`}>
                    <KindIcon size={20} />
                  </span>
                  <span>
                    <strong>{entry.label}</strong>
                    <small>{entry.description}</small>
                  </span>
                </button>
              );
            })}
          </div>

          <div className="new-document-configuration">
            <div className="configuration-heading">
              <span>
                <strong>{definition.label}</strong>
                <small>All dimensions use integer coordinates.</small>
              </span>
              <span className={`configuration-mode ${definition.tone}`}>
                {kind === "illustration"
                  ? "Canvas"
                  : kind === "tilemap"
                    ? "Map"
                    : "Pixel Art"}
              </span>
            </div>
            <label className="dialog-field">
              <span>Document name</span>
              <input
                autoFocus
                aria-label="Document name"
                value={name}
                maxLength={200}
                ref={bindDraftField("name")} onChange={(event) => { if (event?.defaultPrevented) return; if (ownsDraftField("name", event.currentTarget)) setDraftField("name", event.currentTarget.value); }}
                placeholder={
                  kind === "illustration"
                    ? "Untitled illustration"
                    : kind === "project"
                      ? "Untitled pixel project"
                      : `Untitled pixel ${kind}`
                }
              />
            </label>
            <div className="dialog-size-row">
              <label className="dialog-field">
                <span>
                  {kind === "tilemap"
                    ? "Map width"
                    : kind === "project"
                      ? "Starting sprite width"
                      : "Width"}
                </span>
                <div className="unit-input">
                  <input
                    aria-label="Document width"
                    type="number"
                    min="1"
                    max="8192"
                    value={width}
                    ref={bindDraftField("width")} onChange={(event) => { if (event?.defaultPrevented) return; if (ownsDraftField("width", event.currentTarget)) setDraftField("width", event.currentTarget.value); }}
                  />
                  <em>{kind === "tilemap" ? "tiles" : "px"}</em>
                </div>
              </label>
              <span className="dimension-cross">×</span>
              <label className="dialog-field">
                <span>
                  {kind === "tilemap"
                    ? "Map height"
                    : kind === "project"
                      ? "Starting sprite height"
                      : "Height"}
                </span>
                <div className="unit-input">
                  <input
                    aria-label="Document height"
                    type="number"
                    min="1"
                    max="8192"
                    value={height}
                    ref={bindDraftField("height")} onChange={(event) => { if (event?.defaultPrevented) return; if (ownsDraftField("height", event.currentTarget)) setDraftField("height", event.currentTarget.value); }}
                  />
                  <em>{kind === "tilemap" ? "tiles" : "px"}</em>
                </div>
              </label>
            </div>
            {configuration.options && (kind === "sprite" || kind === "project") && <PixelCreationSizeReview
              kind={kind}
              width={pixelDimension(width, definition.width)}
              height={pixelDimension(height, definition.height)}
            />}
            <div className="document-presets" aria-label="Size presets">
              {documentPresets[kind].map((preset) => (
                <button
                  type="button"
                  key={preset.label}
                  className={
                    configuration.options?.width === preset.width &&
                    configuration.options?.height === preset.height
                      ? "is-active"
                      : ""
                  }
                  onClick={(event) => { if (event?.defaultPrevented) return;
                    setDraftField("width", String(preset.width));
                    setDraftField("height", String(preset.height));
                  }}
                >
                  {preset.label}
                  <small>
                    {preset.width} × {preset.height}
                  </small>
                </button>
              ))}
            </div>
            {customPresets.some((preset) => preset.kind === kind) && <div className="custom-document-presets" aria-label="Custom document presets">
              {customPresets.filter((preset) => preset.kind === kind).map((preset) => {
                const presetDraft = newDocumentPresetDraft(draft, preset, definition);
                const active = newDocumentConfigurationsMatch(configuration.options, presetDraft ? prepareNewDocumentOptions(presetDraft).options : undefined);
                return <div className={`custom-document-preset ${active ? "is-active" : ""}`} key={preset.id}>
                  <button type="button" aria-pressed={active} onClick={(event) => { if (event?.defaultPrevented) return; return applyPreset(preset); }}><strong>{preset.name}</strong><small>{preset.options.width ?? definition.width} × {preset.options.height ?? definition.height}</small></button>
                  <button type="button" className="delete-custom-preset" aria-label={`Delete ${preset.name} preset`} title="Delete preset" onClick={(event) => { if (event?.defaultPrevented) return; return void deletePreset(preset.id); }}><X size={13} /></button>
                </div>;
              })}
            </div>}
            <div className="save-document-preset">
              <label className="dialog-field"><span>Reusable preset name</span><input value={presetName} maxLength={80} placeholder={`${pixelDimension(width, definition.width)} × ${pixelDimension(height, definition.height)}`} ref={bindDraftField("presetName")} onChange={(event) => { if (event?.defaultPrevented) return; if (ownsDraftField("presetName", event.currentTarget)) setDraftField("presetName", event.currentTarget.value); }} /></label>
              <button type="button" disabled={busy || !configuration.options || !presetName.trim() || presetName.trim().length > 80} onClick={(event) => { if (event?.defaultPrevented) return; return void savePreset(); }}>{savingPreset ? "Saving…" : "Save current"}</button>
            </div>

            {kind === "illustration" && (
              <div className="configuration-section">
                <span className="configuration-label">Background</span>
                <div className="background-options">
                  <button
                    type="button"
                    className={
                      backgroundMode === "transparent" ? "is-active" : ""
                    }
                    onClick={(event) => { if (event?.defaultPrevented) return; return setDraftField("backgroundMode", "transparent"); }}
                  >
                    <span className="transparent-preview" />
                    Transparent
                  </button>
                  <button
                    type="button"
                    className={backgroundMode === "solid" ? "is-active" : ""}
                    onClick={(event) => { if (event?.defaultPrevented) return; return setDraftField("backgroundMode", "solid"); }}
                  >
                    <span
                      className="solid-preview"
                      style={{ backgroundColor }}
                    />
                    Solid color
                  </button>
                  {backgroundMode === "solid" && (
                    <input
                      aria-label="Artboard background color"
                      type="color"
                      value={backgroundColor.slice(0, 7)}
                      onChange={(event) => { if (event?.defaultPrevented) return; return setDraftField("backgroundColor", (current) => colorWithRgb(current, event.target.value)); }
                      }
                    />
                  )}
                </div>
              </div>
            )}

            {kind === "tilemap" && (
              <div className="configuration-section tilemap-options">
                <label className="dialog-field">
                  <span>Grid orientation</span>
                  <select
                    aria-label="Tilemap orientation"
                    value={orientation}
                    ref={bindDraftField("orientation")} onChange={(event) => { if (event?.defaultPrevented) return; if (ownsDraftField("orientation", event.currentTarget)) setDraftField("orientation", event.currentTarget.value as "orthogonal" | "isometric"); }}
                  >
                    <option value="orthogonal">Orthogonal</option>
                    <option value="isometric">Isometric</option>
                  </select>
                </label>
                <label className="dialog-field">
                  <span>Tile width</span>
                  <div className="unit-input">
                    <input
                      aria-label="Tile width"
                      type="number"
                      min="1"
                      max="1024"
                      value={tileWidth}
                      ref={bindDraftField("tileWidth")} onChange={(event) => { if (event?.defaultPrevented) return; if (ownsDraftField("tileWidth", event.currentTarget)) setDraftField("tileWidth", event.currentTarget.value); }}
                    />
                    <em>px</em>
                  </div>
                </label>
                <label className="dialog-field">
                  <span>Tile height</span>
                  <div className="unit-input">
                    <input
                      aria-label="Tile height"
                      type="number"
                      min="1"
                      max="1024"
                      value={tileHeight}
                      ref={bindDraftField("tileHeight")} onChange={(event) => { if (event?.defaultPrevented) return; if (ownsDraftField("tileHeight", event.currentTarget)) setDraftField("tileHeight", event.currentTarget.value); }}
                    />
                    <em>px</em>
                  </div>
                </label>
                {configuration.options && <TilemapStorageChoice
                  infinite={infinite}
                  width={pixelDimension(width, definition.width)}
                  height={pixelDimension(height, definition.height)}
                  tileWidth={pixelDimension(tileWidth, 16)}
                  tileHeight={pixelDimension(tileHeight, 16)}
                  orientation={orientation}
                  onChange={(value) => setDraftField("infinite", value)}
                />}
              </div>
            )}
          </div>
        </div>
        </fieldset>
        {creation.error && <p className="entry-dialog-error" role="alert">{creation.error}</p>}
        {busy && <p className="new-document-pending-note" role="status">Closing this dialog does not stop {creating ? "document creation" : savingPreset ? "preset saving" : "preset deletion"}.</p>}
        <footer className="modal-footer">
          <button
            type="button"
            className="secondary-modal-button"
            onClick={close}
          >
            {busy ? "Close" : "Cancel"}
          </button>
          <button
            type="submit"
            className="primary-modal-button"
            aria-disabled={busy || !creation.options}
          >
            <FilePlus2 size={16} />
            {creating ? "Creating…" : `Create ${definition.label}`}
          </button>
        </footer>
      </form>
    </ModalShell>
  );
}

function BatchResultDialog({ title, result, onClose, returnFocusRef }: { title: string; result: BatchDocumentResult; onClose: (event?: React.MouseEvent<HTMLButtonElement>) => void; returnFocusRef?: RefObject<HTMLElement | null> }) {
  const failed = result.items.filter((item) => item.status === "failed").length;
  return <EditorDialog title={title} description={`${result.items.length} document${result.items.length === 1 ? "" : "s"} processed${failed ? ` · ${failed} failed` : ""}.`} className="batch-result-dialog" onClose={onClose} returnFocusRef={returnFocusRef}>
    <div className="batch-result-list" role="region" aria-label={`${title} details`} tabIndex={0}>{result.items.map((item) => <div className={`batch-result-row is-${item.status}`} key={item.documentId}>
      <span>
        <strong>{item.name}</strong>
        {item.filePath && <small title={item.filePath}>{item.filePath}</small>}
        {item.error && <small className="batch-result-detail">{item.error}</small>}
        {item.warnings?.map((warning, index) => <small className="batch-result-detail" key={index}>Warning: {warning}</small>)}
      </span>
      <em>{item.status}</em>
    </div>)}</div>
    <footer className="modal-footer"><button type="button" className="primary-modal-button" onClick={(event) => { if (event?.defaultPrevented) return; onClose(event); }}>Done</button></footer>
  </EditorDialog>;
}

function BatchExportDialog({ documentCount, onClose }: { documentCount: number; onClose: () => void }) {
  const returnFocusRef = useRef<HTMLElement | null>(typeof document !== "undefined" && document.activeElement instanceof HTMLElement ? document.activeElement : null);
  const [format, setFormat, formatRef] = usePointerState<"png" | "jpeg" | "webp" | "gif" | "apng" | "sprite-sheet">("png");
  const [scale, setScale, scaleRef] = usePointerState(1);
  const [animationTagName, setAnimationTagName, animationTagNameRef] = usePointerState("");
  const [running, setRunning] = useState(false);
  const [result, setResult, resultRef] = usePointerState<BatchDocumentResult | undefined>(undefined);
  const [error, setError] = useState<string>();
  const documentCountRef = useRef(documentCount);
  useLayoutEffect(() => { documentCountRef.current = documentCount; }, [documentCount]);
  const exportSession = useRef({ open: true, pending: false });
  const formatSourceRef = useRef<{ source: HTMLSelectElement; lease: object } | undefined>(undefined);
  const scaleSourceRef = useRef<{ source: HTMLSelectElement; lease: object } | undefined>(undefined);
  const tagSourceRef = useRef<{ source: HTMLInputElement; lease: object } | undefined>(undefined);
  const fieldLease = {};
  useLayoutEffect(() => {
    const session = exportSession.current;
    session.open = true;
    return () => { session.open = false; };
  }, []);
  const close = (event?: React.MouseEvent<HTMLButtonElement>) => {
    if (event?.defaultPrevented) return;
    if (!exportSession.current.open) return;
    exportSession.current.open = false;
    onClose();
  };
  const holdPendingFields = (event: React.SyntheticEvent) => {
    if (exportSession.current.open && !exportSession.current.pending && !resultRef.current) return;
    event.preventDefault();
    event.stopPropagation();
  };
  const canChangeSettings = () => exportSession.current.open && !exportSession.current.pending && !resultRef.current;
  const run = async () => {
    if (!exportSession.current.open || exportSession.current.pending || resultRef.current || documentCountRef.current === 0) return;
    const format = formatRef.current; const scale = scaleRef.current; const animationTagName = animationTagNameRef.current;
    exportSession.current.pending = true;
    setRunning(true);
    setError(undefined);
    try {
      const next = await window.aidraw.batchExportDocuments(format, {
        scale,
        animationTagName: ["gif", "apng", "sprite-sheet"].includes(format) && animationTagName.trim() ? animationTagName.trim() : undefined,
      });
      if (exportSession.current.open && !next.cancelled) setResult(next);
    } catch {
      if (exportSession.current.open) setError("Export completion could not be confirmed. Check the destination folder before trying again.");
    } finally {
      exportSession.current.pending = false;
      if (exportSession.current.open) setRunning(false);
    }
  };
  if (result) return <BatchResultDialog title="Batch export complete" result={result} onClose={close} returnFocusRef={returnFocusRef} />;
  return <EditorDialog title="Batch export" description={`Export all ${documentCount} open documents into one folder with collision-safe filenames.`} className="batch-export-dialog" onClose={close} returnFocusRef={returnFocusRef}><fieldset className="batch-export-fields" disabled={running} aria-busy={running} onChangeCapture={holdPendingFields} onClickCapture={holdPendingFields}><div className="entry-dialog-body"><label className="dialog-field"><span>Format</span><select autoFocus value={format} ref={(source) => { if (source) formatSourceRef.current = { source, lease: fieldLease }; else if (formatSourceRef.current?.lease === fieldLease) formatSourceRef.current = undefined; }} onChange={(event) => { if (event?.defaultPrevented) return; if (!event.currentTarget.isConnected || formatSourceRef.current?.source !== event.currentTarget || formatSourceRef.current?.lease !== fieldLease) return; if (canChangeSettings()) setFormat(event.currentTarget.value as typeof format); }}><option value="png">PNG · all documents</option><option value="jpeg">JPEG · all documents</option><option value="webp">WebP · all documents</option><option value="gif">GIF · sprites and keyframed illustrations</option><option value="apng">APNG · sprites and keyframed illustrations</option><option value="sprite-sheet">Sprite sheet + JSON · pixel sprites only</option></select></label><label className="dialog-field"><span>Pixel presentation scale</span><select value={scale} ref={(source) => { if (source) scaleSourceRef.current = { source, lease: fieldLease }; else if (scaleSourceRef.current?.lease === fieldLease) scaleSourceRef.current = undefined; }} onChange={(event) => { if (event?.defaultPrevented) return; if (!event.currentTarget.isConnected || scaleSourceRef.current?.source !== event.currentTarget || scaleSourceRef.current?.lease !== fieldLease) return; if (canChangeSettings()) setScale(Number(event.currentTarget.value)); }}><option value={1}>1× native</option><option value={2}>2×</option><option value={4}>4×</option><option value={8}>8× presentation</option><option value={12}>12× presentation</option><option value={16}>16×</option></select></label>{["gif", "apng", "sprite-sheet"].includes(format) && <label className="dialog-field"><span>Shared pixel-animation tag (optional)</span><input maxLength={120} value={animationTagName} ref={(source) => { if (source) tagSourceRef.current = { source, lease: fieldLease }; else if (tagSourceRef.current?.lease === fieldLease) tagSourceRef.current = undefined; }} onChange={(event) => { if (event?.defaultPrevented) return; if (!event.currentTarget.isConnected || tagSourceRef.current?.source !== event.currentTarget || tagSourceRef.current?.lease !== fieldLease) return; if (canChangeSettings()) setAnimationTagName(event.currentTarget.value); }} placeholder="exact ID or unique name" /><small>Each pixel sprite resolves one exact ID or unambiguous case-insensitive name independently; duplicate names are refused. Leave blank to also export complete illustration timelines.</small></label>}<p className="batch-export-note">Illustrations remain at native size. Unsupported documents are reported as skipped rather than silently converted.</p></div></fieldset>{error && <p className="batch-export-feedback" role="alert">{error}</p>}{running && <p className="batch-export-feedback" role="status">Closing this dialog does not stop the export.</p>}<footer className="modal-footer"><button type="button" className="secondary-modal-button" onClick={close}>{running ? "Close" : "Cancel"}</button><button type="button" className="primary-modal-button" aria-disabled={running || documentCount === 0} onClick={(event) => { if (event?.defaultPrevented) return; void run(); }}><Download size={15} />{running ? "Exporting…" : "Choose folder and export"}</button></footer></EditorDialog>;
}

function DocumentActivityBadge({ document }: { document: DocumentTab }) {
  if (!document.activityState || !document.activityActor) return null;
  const active = document.activityState === "active";
  const cursor = document.activityCursor;
  const cursorLabel = cursor
    ? ` · ${cursor.tool ?? "cursor"} at ${Math.round(cursor.x)}, ${Math.round(cursor.y)}`
    : "";
  const label = active
    ? `${document.activityActor.name} is working in ${document.name}${cursorLabel}`
    : document.activityState === "complete"
      ? `${document.activityActor.name} finished work in ${document.name}`
      : `${document.activityActor.name} needs attention in ${document.name}`;
  return (
    <span
      className={`tab-activity-badge is-${document.activityState}`}
      data-activity-state={document.activityState}
      data-actor-id={document.activityActor.id}
      data-cursor-x={cursor?.x}
      data-cursor-y={cursor?.y}
      data-cursor-tool={cursor?.tool}
      role="status"
      aria-label={label}
      title={label}
      style={{ "--actor": document.activityActor.color } as React.CSSProperties}
    >
      <MousePointer2 size={10} strokeWidth={2.5} />
    </span>
  );
}

function DocumentTabs({ creating, setCreating }: {
  creating?: NewDocumentKind;
  setCreating: (kind?: NewDocumentKind) => void;
}) {
  const snapshot = useEditorStore((state) => state.snapshot);
  const activate = useEditorStore((state) => state.activate);
  const notify = useEditorStore((state) => state.notify);
  const fileActionPendingRef = useRef(false);
  const fileActionsMountedRef = useRef(true);
  const [fileActionPending, setFileActionPending] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [batchExporting, setBatchExporting] = useState(false);
  const [batchReport, setBatchReport] = useState<{ title: string; result: BatchDocumentResult }>();
  const [scrollState, setScrollState] = useState({ left: false, right: false });
  const [allTabsFocusIndex, setAllTabsFocusIndex] = useState(0);
  const viewportRef = useRef<HTMLDivElement>(null);
  const allTabsRef = useRef<HTMLDivElement>(null);
  const allTabsButtonRef = useRef<HTMLButtonElement>(null);
  const allTabsMenuRef = useRef<HTMLDivElement>(null);
  const allTabsTypeaheadRef = useRef<MenuTypeaheadState>({ query: "", at: 0 });
  const focusAfterCloseRef = useRef<string | undefined>(undefined);
  const allTabsMenuId = useId();
  const documents = useMemo(() => snapshot?.documents ?? [], [snapshot?.documents]);
  const resolvedAllTabsFocusIndex = Math.min(
    allTabsFocusIndex,
    Math.max(0, documents.length + 2),
  );

  useEffect(() => {
    fileActionsMountedRef.current = true;
    return () => { fileActionsMountedRef.current = false; };
  }, []);

  useEffect(
    () =>
      window.aidraw.onNewDocumentRequested((kind) => {
        if (globalThis.document.querySelector('[aria-modal="true"]')) return;
        setShowAll(false);
        setCreating(kind ?? "illustration");
      }),
    [setCreating],
  );

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      if (event.altKey || event.ctrlKey === event.metaKey || event.key.toLowerCase() !== "n")
        return;
      if (globalThis.document.querySelector('[aria-modal="true"]')) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      setShowAll(false);
      setCreating(event.shiftKey ? "sprite" : "illustration");
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [setCreating]);

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const update = () => {
      const next = {
        left: viewport.scrollLeft > 1,
        right:
          viewport.scrollLeft + viewport.clientWidth < viewport.scrollWidth - 1,
      };
      setScrollState((current) =>
        current.left === next.left && current.right === next.right
          ? current
          : next,
      );
    };
    const frame = window.requestAnimationFrame(() => {
      const active = viewport.querySelector<HTMLElement>(
        ".document-tab.is-active",
      );
      if (active) {
        const activeBounds = active.getBoundingClientRect();
        const viewportBounds = viewport.getBoundingClientRect();
        if (activeBounds.left < viewportBounds.left)
          viewport.scrollTo({
            left: Math.max(
              0,
              viewport.scrollLeft -
                (viewportBounds.left - activeBounds.left) -
                8,
            ),
            behavior: "smooth",
          });
        else if (activeBounds.right > viewportBounds.right)
          viewport.scrollTo({
            left:
              viewport.scrollLeft +
              activeBounds.right -
              viewportBounds.right +
              8,
            behavior: "smooth",
          });
      }
      update();
    });
    const observer = new ResizeObserver(update);
    observer.observe(viewport);
    viewport.addEventListener("scroll", update, { passive: true });
    return () => {
      window.cancelAnimationFrame(frame);
      observer.disconnect();
      viewport.removeEventListener("scroll", update);
    };
  }, [documents.length, snapshot?.activeDocumentId]);

  useEffect(() => {
    const closingId = focusAfterCloseRef.current;
    if (!closingId || documents.some((entry) => entry.id === closingId)) return;
    const frame = window.requestAnimationFrame(() => {
      if (focusAfterCloseRef.current !== closingId) return;
      focusAfterCloseRef.current = undefined;
      const focused = globalThis.document.activeElement;
      if (focused && focused !== globalThis.document.body && focused.isConnected) return;
      viewportRef.current
        ?.querySelector<HTMLButtonElement>('.document-tab[tabindex="0"]')
        ?.focus();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [documents]);

  useLayoutEffect(() => {
    allTabsTypeaheadRef.current = { query: "", at: 0 };
    if (showAll) allTabsMenuRef.current
      ?.querySelector<HTMLButtonElement>('[role="menuitem"][tabindex="0"]')
      ?.focus();
  }, [showAll]);

  useEffect(() => {
    if (!showAll) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!allTabsRef.current?.contains(event.target as Node))
        setShowAll(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      if (event.key !== "Escape") return;
      if (!allTabsMenuRef.current?.contains(event.target as Node)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      setShowAll(false);
      allTabsButtonRef.current?.focus();
    };
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [showAll]);

  const scrollTabs = (direction: -1 | 1) => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    viewport.scrollBy({
      left: direction * Math.max(220, viewport.clientWidth * 0.72),
      behavior: "smooth",
    });
  };

  const closeDocumentTab = async (documentId: string, restoreFocus: boolean) => {
    if (!fileActionsMountedRef.current || fileActionPendingRef.current) return;
    fileActionPendingRef.current = true;
    setFileActionPending(true);
    if (restoreFocus) focusAfterCloseRef.current = documentId;
    try {
      const result = await window.aidraw.closeDocument(documentId);
      if (!fileActionsMountedRef.current) return;
      if (!result.closed) {
        if (focusAfterCloseRef.current === documentId) focusAfterCloseRef.current = undefined;
        if (result.reason && result.reason !== "cancelled") notify(result.reason, "warning");
      }
    } catch {
      if (focusAfterCloseRef.current === documentId) focusAfterCloseRef.current = undefined;
      if (fileActionsMountedRef.current) notify("Closing could not be confirmed. Check the open documents before trying again.", "warning");
    } finally {
      fileActionPendingRef.current = false;
      if (fileActionsMountedRef.current) setFileActionPending(false);
    }
  };

  const closeAllTabs = (restoreFocus: boolean) => {
    if (restoreFocus) allTabsButtonRef.current?.focus();
    setShowAll(false);
  };
  const handleAllTabsBlur = (event: React.FocusEvent<HTMLDivElement>) => {
    if (!event.currentTarget.contains(event.relatedTarget)) closeAllTabs(false);
  };

  const runBatchFileAction = async (action: "save" | "close") => {
    if (!fileActionsMountedRef.current || fileActionPendingRef.current) return;
    fileActionPendingRef.current = true;
    setFileActionPending(true);
    closeAllTabs(true);
    try {
      const result = await (action === "save" ? window.aidraw.saveAllDocuments() : window.aidraw.closeAllDocuments());
      if (fileActionsMountedRef.current && !result.cancelled) setBatchReport({ title: action === "save" ? "Save All complete" : "Close All complete", result });
    } catch {
      if (fileActionsMountedRef.current) notify(action === "save" ? "Save All completion could not be confirmed. Check the drawings and their files before trying again." : "Close All completion could not be confirmed. Check the open documents before trying again.", "warning");
    } finally {
      fileActionPendingRef.current = false;
      if (fileActionsMountedRef.current) setFileActionPending(false);
    }
  };

  const toggleAllTabs = (event?: React.MouseEvent<HTMLButtonElement>) => {
    if (event?.defaultPrevented) return;
    if (showAll) {
      setShowAll(false);
      return;
    }
    setAllTabsFocusIndex(
      Math.max(
        0,
        documents.findIndex(
          (document) => document.id === snapshot?.activeDocumentId,
        ),
      ),
    );
    setShowAll(true);
  };

  const handleAllTabsMenuKeys = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (
      event.defaultPrevented ||
      event.nativeEvent.isComposing ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey
    )
      return;
    const items = allTabsMenuRef.current?.querySelectorAll<HTMLButtonElement>(
      '[role="menuitem"]',
    );
    if (!items?.length) return;
    const currentIndex = [...items].findIndex((item) => item === event.target);
    const navigationIndex = event.shiftKey ? undefined : menuFocusIndex(event.key, currentIndex, items.length);
    const typed = navigationIndex === undefined ? menuTypeahead(
      event.key, currentIndex, [...items].map((item) => item.dataset.menuLabel ?? ""),
      allTabsTypeaheadRef.current, performance.now(),
    ) : undefined;
    allTabsTypeaheadRef.current = typed?.state ?? { query: "", at: 0 };
    if (navigationIndex === undefined && !typed) return;
    event.preventDefault();
    event.stopPropagation();
    const nextIndex = navigationIndex ?? typed?.index;
    if (nextIndex === undefined) return;
    setAllTabsFocusIndex(nextIndex);
    items[nextIndex].focus();
  };

  return (
    <div className="document-tabs">
      <button
        className="tab-scroll-control"
        aria-label="Scroll document tabs left"
        title="Earlier documents"
        disabled={!scrollState.left}
        onClick={(event) => { if (event?.defaultPrevented) return; scrollTabs(-1); }}
      >
        <ChevronLeft size={15} />
      </button>
      <div
        className="document-tab-viewport"
        ref={viewportRef}
        role="tablist"
        aria-label="Open documents"
      >
        {documents.map((document, index) => {
          const active = document.id === snapshot?.activeDocumentId;
          return (
            <div
              key={document.id}
              className={`document-tab-shell ${active ? "is-active" : ""}`}
              role="presentation"
            >
              <button
                type="button"
                className={`document-tab ${active ? "is-active" : ""}`}
                onClick={(event) => { if (event?.defaultPrevented) return; void activate(document.id); }}
                onKeyDown={(event) => {
                  if (
                    event.defaultPrevented ||
                    event.nativeEvent.isComposing ||
                    event.altKey ||
                    event.ctrlKey ||
                    event.metaKey ||
                    event.shiftKey
                  )
                    return;
                  const nextIndex = documentTabFocusIndex(
                    event.key,
                    index,
                    documents.length,
                  );
                  if (nextIndex === undefined) return;
                  event.preventDefault();
                  event.stopPropagation();
                  const nextTab = viewportRef.current?.querySelectorAll<HTMLButtonElement>(
                    ".document-tab",
                  )[nextIndex];
                  nextTab?.focus();
                  void activate(documents[nextIndex].id);
                }}
                role="tab"
                title={document.name}
                aria-selected={active}
                tabIndex={active ? 0 : -1}
              >
                <span className={`mode-dot ${document.kind}`} />
                <span className="document-tab-name">{document.name}</span>
                {document.dirty && (
                  <span className="dirty-dot" aria-label="Unsaved changes" />
                )}
                <DocumentActivityBadge document={document} />
              </button>
              <button
                type="button"
                tabIndex={active ? 0 : -1}
                className="tab-close"
                aria-label={`Close ${document.name}`}
                onClick={(event) => { if (event?.defaultPrevented) return; void closeDocumentTab(document.id, active); }}
              >
                <X size={12} />
              </button>
            </div>
          );
        })}
      </div>
      <button
        className="tab-scroll-control"
        aria-label="Scroll document tabs right"
        title="Later documents"
        disabled={!scrollState.right}
        onClick={(event) => { if (event?.defaultPrevented) return; scrollTabs(1); }}
      >
        <ChevronRight size={15} />
      </button>
      <div className="all-tabs-wrap" ref={allTabsRef}>
        <button
          ref={allTabsButtonRef}
          className={`all-tabs-button ${showAll ? "is-active" : ""}`}
          aria-label="All open documents"
          aria-haspopup="menu"
          aria-expanded={showAll}
          aria-controls={allTabsMenuId}
          title={`${documents.length} open documents`}
          onClick={toggleAllTabs}
        >
          <span>{documents.length}</span>
          <ChevronDown size={13} />
        </button>
        {showAll && (
          <div
            id={allTabsMenuId}
            ref={allTabsMenuRef}
            className="all-tabs-menu popover"
            role="menu"
            aria-label="All open documents"
            aria-description="Use arrow keys or type a name to move focus. Press Enter to choose the focused item."
            onKeyDown={handleAllTabsMenuKeys}
            onBlur={handleAllTabsBlur}
          >
            <div className="popover-title">
              {documents.length} open documents
            </div>
            <div className="all-tabs-list">
              {documents.map((document, index) => (
                <button
                  type="button"
                  role="menuitem"
                  tabIndex={resolvedAllTabsFocusIndex === index ? 0 : -1}
                  className={
                    document.id === snapshot?.activeDocumentId
                      ? "is-active"
                      : ""
                  }
                  key={document.id}
                  title={document.name}
                  data-menu-label={document.name}
                  onClick={(event) => {
                    if (event?.defaultPrevented) return;
                    closeAllTabs(true);
                    void activate(document.id);
                  }}
                >
                  <span className={`mode-dot ${document.kind}`} />
                  <span>{document.name}</span>
                  {document.dirty && (
                    <span className="dirty-dot" aria-label="Unsaved changes" />
                  )}
                  <DocumentActivityBadge document={document} />
                </button>
              ))}
            </div>
            <div className="all-tabs-batch-actions" role="group" aria-label="All-document actions"><button type="button" role="menuitem" tabIndex={resolvedAllTabsFocusIndex === documents.length ? 0 : -1} data-menu-label="Save all" aria-disabled={fileActionPending} onClick={(event) => { if (event?.defaultPrevented) return; void runBatchFileAction("save"); }}><Save size={13} /> Save all</button><button type="button" role="menuitem" tabIndex={resolvedAllTabsFocusIndex === documents.length + 1 ? 0 : -1} data-menu-label="Batch export" onClick={(event) => { if (event?.defaultPrevented) return; closeAllTabs(true); setBatchExporting(true); }}><Download size={13} /> Batch export</button><button type="button" role="menuitem" tabIndex={resolvedAllTabsFocusIndex === documents.length + 2 ? 0 : -1} className="is-danger" data-menu-label="Close all" aria-disabled={fileActionPending} onClick={(event) => { if (event?.defaultPrevented) return; void runBatchFileAction("close"); }}><X size={13} /> Close all</button></div>
          </div>
        )}
      </div>
      <div className="new-document-wrap">
        <button
          className="icon-button new-tab"
          aria-label="New document"
          title="New document"
          onClick={(event) => {
            if (event?.defaultPrevented) return;
            event.currentTarget.focus({ preventScroll: true });
            setCreating("illustration");
          }}
        >
          <FilePlus2 size={17} />
        </button>
        {creating && (
          <NewDocumentDialog
            initialKind={creating}
            onClose={() => setCreating(undefined)}
          />
        )}
        {batchExporting && <BatchExportDialog documentCount={documents.length} onClose={() => setBatchExporting(false)} />}
        {batchReport && !creating && !batchExporting && <BatchResultDialog title={batchReport.title} result={batchReport.result} onClose={() => setBatchReport((current) => current === batchReport ? undefined : current)} />}
      </div>
    </div>
  );
}

function SpriteSheetImportDialog({ selection, onClose }: { selection: SpriteSheetSelection; onClose: () => void }) {
  const notify = useEditorStore((state) => state.notify);
  const [options, setOptions, optionsRef] = usePointerState<SpriteSheetSliceOptions>({ frameWidth: selection.suggestedFrameWidth, frameHeight: selection.suggestedFrameHeight, marginX: 0, marginY: 0, spacingX: 0, spacingY: 0, order: "rows", durationMs: 100, trimTransparent: false, skipEmpty: false });
  const [numbers, setNumbers, numbersRef] = usePointerState<SpriteSheetNumberDrafts>({});
  const [busy, setBusy, busyRef] = usePointerState(false); const [submitError, setSubmitError] = useState<string>();
  const active = useRef(true);
  type SliceFieldKey = SpriteSheetNumberKey | "order" | "trimTransparent" | "skipEmpty";
  const fieldSourcesRef = useRef<Partial<Record<SliceFieldKey, { source: HTMLInputElement | HTMLSelectElement; lease: object }>>>({});
  const fieldLease = {};
  const bindField = (key: SliceFieldKey) => (source: HTMLInputElement | HTMLSelectElement | null) => { if (source) fieldSourcesRef.current[key] = { source, lease: fieldLease }; else if (fieldSourcesRef.current[key]?.lease === fieldLease) fieldSourcesRef.current[key] = undefined; };
  const ownsField = (key: SliceFieldKey, source: HTMLInputElement | HTMLSelectElement) => source.isConnected && fieldSourcesRef.current[key]?.source === source && fieldSourcesRef.current[key]?.lease === fieldLease;
  useLayoutEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  const close = () => { if (active.current) { active.current = false; onClose(); } };
  const available = () => active.current && !busyRef.current;
  const layoutState = useMemo(() => prepareSpriteSheetDraft(selection.width, selection.height, options, numbers), [numbers, options, selection.height, selection.width]);
  const setNumber = (key: SpriteSheetNumberKey, value: string) => { if (available()) { setNumbers((current) => ({ ...current, [key]: value })); setSubmitError(undefined); } };
  const changeOptions = (update: Partial<SpriteSheetSliceOptions>) => { if (available()) { setOptions((current) => ({ ...current, ...update })); setSubmitError(undefined); } };
  const submit = async () => {
    if (!available()) return;
    const current = prepareSpriteSheetDraft(selection.width, selection.height, optionsRef.current, numbersRef.current);
    if (!current.layout || !current.options) { setSubmitError(current.error); return; }
    setBusy(true); setSubmitError(undefined);
    try {
      const result = await window.aidraw.importSpriteSheet(selection.id, current.options);
      if (!active.current) return;
      if (result.imported) { notify(`Imported ${current.layout.frames.length} sprite-sheet cell${current.layout.frames.length === 1 ? "" : "s"}. ${result.warnings.join(" ")}`, result.warnings.length ? "warning" : "success"); close(); }
      else if (!result.cancelled) setSubmitError(result.warnings.join(" ") || "The sprite sheet was not imported. Your slice settings are retained.");
    } catch (error) { if (active.current) setSubmitError(`Import completion could not be confirmed. Check the document tabs before trying again. ${error instanceof Error ? error.message : String(error)}`); }
    finally { if (active.current) setBusy(false); }
  };
  return <ModalShell title={`Slice sprite sheet · ${selection.name}`} description={`${selection.width} × ${selection.height}px · selection expires at ${new Date(selection.expiresAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`} onClose={close} className="sprite-sheet-dialog">
    <form noValidate aria-busy={busy} onSubmit={(event) => { if (event.defaultPrevented) return; event.preventDefault(); void submit(); }}>
      <div className="sprite-sheet-dialog-body">
        <div className="sprite-sheet-preview"><svg viewBox={`0 0 ${selection.width} ${selection.height}`} preserveAspectRatio="xMidYMid meet" aria-label="Sprite-sheet slice preview"><image href={selection.previewDataUrl} x="0" y="0" width={selection.width} height={selection.height} />{layoutState.layout?.frames.slice(0, 512).map((frame) => <rect key={frame.index} x={frame.x} y={frame.y} width={frame.width} height={frame.height} />)}</svg><small>{layoutState.layout ? `${layoutState.layout.frames.length} of ${layoutState.layout.availableFrames} cells · ${layoutState.layout.columns} columns × ${layoutState.layout.rows} rows` : layoutState.error}</small></div>
        <div className="sprite-sheet-fields">
          <label className="dialog-field"><span>Frame width</span><div className="unit-input"><input autoFocus type="number" min="1" max="8192" value={numbers.frameWidth ?? String(options.frameWidth)} readOnly={busy} ref={bindField("frameWidth")} onChange={(event) => { if (event?.defaultPrevented) return; if (ownsField("frameWidth", event.currentTarget)) setNumber("frameWidth", event.currentTarget.value); }} /><em>px</em></div></label>
          <label className="dialog-field"><span>Frame height</span><div className="unit-input"><input type="number" min="1" max="8192" value={numbers.frameHeight ?? String(options.frameHeight)} readOnly={busy} ref={bindField("frameHeight")} onChange={(event) => { if (event?.defaultPrevented) return; if (ownsField("frameHeight", event.currentTarget)) setNumber("frameHeight", event.currentTarget.value); }} /><em>px</em></div></label>
          <label className="dialog-field"><span>Margin X</span><input type="number" min="0" max="8191" value={numbers.marginX ?? String(options.marginX)} readOnly={busy} ref={bindField("marginX")} onChange={(event) => { if (event?.defaultPrevented) return; if (ownsField("marginX", event.currentTarget)) setNumber("marginX", event.currentTarget.value); }} /></label>
          <label className="dialog-field"><span>Margin Y</span><input type="number" min="0" max="8191" value={numbers.marginY ?? String(options.marginY)} readOnly={busy} ref={bindField("marginY")} onChange={(event) => { if (event?.defaultPrevented) return; if (ownsField("marginY", event.currentTarget)) setNumber("marginY", event.currentTarget.value); }} /></label>
          <label className="dialog-field"><span>Spacing X</span><input type="number" min="0" max="8191" value={numbers.spacingX ?? String(options.spacingX)} readOnly={busy} ref={bindField("spacingX")} onChange={(event) => { if (event?.defaultPrevented) return; if (ownsField("spacingX", event.currentTarget)) setNumber("spacingX", event.currentTarget.value); }} /></label>
          <label className="dialog-field"><span>Spacing Y</span><input type="number" min="0" max="8191" value={numbers.spacingY ?? String(options.spacingY)} readOnly={busy} ref={bindField("spacingY")} onChange={(event) => { if (event?.defaultPrevented) return; if (ownsField("spacingY", event.currentTarget)) setNumber("spacingY", event.currentTarget.value); }} /></label>
          <label className="dialog-field"><span>Frame count</span><input type="number" min="1" max="4096" placeholder="All cells" value={numbers.frameCount ?? (options.frameCount === undefined ? "" : String(options.frameCount))} readOnly={busy} ref={bindField("frameCount")} onChange={(event) => { if (event?.defaultPrevented) return; if (ownsField("frameCount", event.currentTarget)) setNumber("frameCount", event.currentTarget.value); }} /></label>
          <label className="dialog-field"><span>Read order</span><select value={options.order} disabled={busy} ref={bindField("order")} onChange={(event) => { if (event?.defaultPrevented) return; if (ownsField("order", event.currentTarget)) changeOptions({ order: event.currentTarget.value as SpriteSheetSliceOptions["order"] }); }}><option value="rows">Rows first</option><option value="columns">Columns first</option></select></label>
          <label className="dialog-field"><span>Frame duration</span><div className="unit-input"><input type="number" min="1" max="60000" value={numbers.durationMs ?? String(options.durationMs)} readOnly={busy} ref={bindField("durationMs")} onChange={(event) => { if (event?.defaultPrevented) return; if (ownsField("durationMs", event.currentTarget)) setNumber("durationMs", event.currentTarget.value); }} /><em>ms</em></div></label>
          <div className="sprite-sheet-toggles"><label><input type="checkbox" checked={options.trimTransparent} disabled={busy} ref={bindField("trimTransparent")} onChange={(event) => { if (event?.defaultPrevented) return; if (ownsField("trimTransparent", event.currentTarget)) changeOptions({ trimTransparent: event.currentTarget.checked }); }} /><span><strong>Trim shared transparent border</strong><small>Keeps every frame aligned to one common crop.</small></span></label><label><input type="checkbox" checked={options.skipEmpty} disabled={busy} ref={bindField("skipEmpty")} onChange={(event) => { if (event?.defaultPrevented) return; if (ownsField("skipEmpty", event.currentTarget)) changeOptions({ skipEmpty: event.currentTarget.checked }); }} /><span><strong>Skip empty cells</strong><small>Fully transparent cells do not become frames.</small></span></label></div>
        </div>
        {(submitError || layoutState.error) && <p className="entry-dialog-error" role="alert">{submitError ?? layoutState.error}</p>}
      </div>
      {busy && <p className="entry-dialog-error" role="status">Closing this dialog does not stop the import.</p>}
      <footer className="modal-footer"><button type="button" className="secondary-modal-button" onClick={(event) => { if (event?.defaultPrevented) return; close(); }}>Cancel</button><button type="submit" className="primary-modal-button" aria-disabled={busy || !layoutState.layout}>{busy ? "Importing…" : "Create animated sprite"}</button></footer>
    </form>
  </ModalShell>;
}

function TopBar({
  inspectorCollapsed,
  onOpenShortcuts,
  onOpenAgentActivity,
  onToggleInspector,
}: {
  inspectorCollapsed: boolean;
  onOpenShortcuts: () => void;
  onOpenAgentActivity: () => void;
  onToggleInspector: () => void;
}) {
  const open = useEditorStore((state) => state.open);
  const save = useEditorStore((state) => state.save);
  const undo = useEditorStore((state) => state.undo);
  const redo = useEditorStore((state) => state.redo);
  const canUndo = useEditorStore((state) => state.snapshot?.canUndo);
  const canRedo = useEditorStore((state) => state.snapshot?.canRedo);
  const snapshot = useEditorStore((state) => state.snapshot);
  const notify = useEditorStore((state) => state.notify);
  const shortcutPreferences = useEditorStore((state) => state.shortcutPreferences);
  const inspectorShortcut = shortcutChordForAction(shortcutPreferences, "toggle-inspector");
  const [creating, setCreating] = useState<NewDocumentKind>();
  const [exportOpening, setExportOpening, exportOpeningRef] = usePointerState<{ documentId: string; revision: number } | undefined>(undefined);
  const exporting = Boolean(exportOpening);
  const [exportPending, setExportPending, exportPendingRef] = usePointerState(false);
  const [exportScale, setExportScale, exportScaleRef] = usePointerState(1);
  const [exportTagSelection, setExportTagSelection, exportTagSelectionRef] = usePointerState<ScopedAnimationTagSelection | undefined>(undefined);
  const [exportCycleSelection, setExportCycleSelection, exportCycleSelectionRef] = usePointerState<{ documentId: string; spriteId: string; cycleId: string } | undefined>(undefined);
  const exportScaleSourceRef = useRef<{ source: HTMLSelectElement; lease: object } | undefined>(undefined);
  const exportTagSourceRef = useRef<{ source: HTMLSelectElement; lease: object } | undefined>(undefined);
  const exportCycleSourceRef = useRef<{ source: HTMLSelectElement; lease: object } | undefined>(undefined);
  const exportFieldLease = {};
  const topBarActive = useRef(true);
  useLayoutEffect(() => { topBarActive.current = true; return () => { topBarActive.current = false; exportOpeningRef.current = undefined; }; }, [exportOpeningRef]);
  const [spriteSheetSelection, setSpriteSheetSelection, spriteSheetSelectionRef] = usePointerState<SpriteSheetSelection | undefined>(undefined);
  const [importPending, setImportPending, importPendingRef] = usePointerState(false);
  const exportWrapRef = useRef<HTMLDivElement>(null);
  const exportButtonRef = useRef<HTMLButtonElement>(null);
  const exportMenuRef = useRef<HTMLDivElement>(null);
  const exportMenuId = useId();
  const document = snapshot?.activeDocument;
  const exportSprite = document?.kind === "pixel" && document.pixelAssets[document.activeAssetId]?.type === "sprite" ? document.pixelAssets[document.activeAssetId] as PixelSprite : undefined;
  const exportTagSpans = useMemo(() => exportSprite ? pixelAnimationTagSpans(exportSprite) : [], [exportSprite]);
  const exportTagId = resolveScopedAnimationTagId(exportTagSelection, document?.id, exportSprite?.id, exportTagSpans.map((span) => span.tag.id));
  const resolveExportCycle = (selection: typeof exportCycleSelection) => document?.kind === "pixel" && selection?.documentId === document.id && selection.spriteId === exportSprite?.id ? document.paletteCycles.find((cycle) => cycle.id === selection.cycleId) : undefined;
  const selectedExportCycle = resolveExportCycle(exportCycleSelection);
  const exportChoices =
    document?.kind === "pixel"
      ? [
          "png",
          "jpeg",
          "webp",
          "svg",
          "pdf",
          "psd",
          ...(document.pixelAssets[document.activeAssetId]?.type === "sprite"
            ? ["gif", "apng", "sprite-sheet"]
            : []),
          ...(["tilemap", "tileset"].includes(
            document.pixelAssets[document.activeAssetId]?.type ?? "",
          )
            ? ["tiled-json", "tiled-xml"]
            : []),
        ]
      : ["png", "jpeg", "webp", "svg", "pdf", "psd", ...(document?.animation.keyframeIds.length ? ["gif", "apng"] : [])];

  useLayoutEffect(() => { setExportOpening(undefined); }, [document?.id, document?.revision, setExportOpening]);
  const canEditExport = () => topBarActive.current && Boolean(exportOpening) && exportOpeningRef.current === exportOpening && !exportPendingRef.current;
  const toggleExport = () => {
    if (!topBarActive.current || exportPendingRef.current) return;
    if (exportOpeningRef.current) { if (exportOpeningRef.current === exportOpening) setExportOpening(undefined); return; }
    const current = useEditorStore.getState().snapshot?.activeDocument;
    if (document && current?.id === document.id && current.revision === document.revision) setExportOpening({ documentId: document.id, revision: document.revision });
  };
  const chooseImport = async (kind: "artwork" | "sprite-sheet") => {
    if (!topBarActive.current || importPendingRef.current || spriteSheetSelectionRef.current) return;
    setImportPending(true);
    try {
      if (kind === "artwork") {
        const pixelMode = useEditorStore.getState().snapshot?.activeDocument?.kind === "pixel";
        const result = await window.aidraw.importFiles(pixelMode);
        if (!topBarActive.current) return;
        if (result.warnings.length) notify(result.warnings.join(" "), "warning");
        else if (result.imported) notify(`Imported ${result.imported} document${result.imported === 1 ? "" : "s"}.`, "success");
      } else {
        const result = await window.aidraw.selectSpriteSheet();
        if (topBarActive.current && result.selection) setSpriteSheetSelection(result.selection);
      }
    } catch (error) {
      if (topBarActive.current) notify(kind === "artwork"
        ? "Import completion could not be confirmed. Check the document tabs before trying again."
        : `The sprite-sheet selection could not be prepared. ${error instanceof Error ? error.message : String(error)}`, "error");
    } finally { if (topBarActive.current) setImportPending(false); }
  };
  const runExport = async (format: Parameters<typeof window.aidraw.exportActiveDocument>[0]) => {
    if (!canEditExport() || !exportOpening || !exportChoices.includes(format)) return;
    const current = useEditorStore.getState();
    if (current.snapshot?.activeDocument?.id !== exportOpening.documentId || current.snapshot.activeDocument.revision !== exportOpening.revision) {
      setExportOpening(undefined); notify("The document changed before export. Reopen Export and review its settings again.", "warning"); return;
    }
    const selectedExportCycle = resolveExportCycle(exportCycleSelectionRef.current);
    const exportTagId = resolveScopedAnimationTagId(exportTagSelectionRef.current, document?.id, exportSprite?.id, exportTagSpans.map((span) => span.tag.id));
    if (selectedExportCycle && (!["gif", "apng", "sprite-sheet"].includes(format) || (format === "gif" && selectedExportCycle.stepMs % 10 !== 0))) return;
    const scale = document?.kind === "pixel" && !["psd", "tiled-json", "tiled-xml"].includes(format) ? exportScaleRef.current : 1;
    const canvasAnimation = current.canvasAnimation;
    const exportFrameId = exportSprite && canvasAnimation?.activeAssetId === exportSprite.id && canvasAnimation.activeFrameId && exportSprite.frames[canvasAnimation.activeFrameId]
      ? canvasAnimation.activeFrameId : exportSprite?.frameIds[0];
    setExportPending(true); setExportOpening(undefined); exportButtonRef.current?.focus();
    try {
      const result = await window.aidraw.exportActiveDocument(format, {
        scale,
        animationTagId: ["gif", "apng", "sprite-sheet"].includes(format) && !selectedExportCycle && exportTagId ? exportTagId : undefined,
        paletteCycleId: ["gif", "apng", "sprite-sheet"].includes(format) ? selectedExportCycle?.id : undefined,
        paletteCycleFrameId: ["gif", "apng", "sprite-sheet"].includes(format) && selectedExportCycle ? exportFrameId : undefined,
      }, exportOpening);
      if (!topBarActive.current || result.cancelled) return;
      if (result.exported) notify([result.filePath ? `Exported ${result.filePath}.` : "Export complete.", ...result.warnings].join(" "), result.warnings.length ? "warning" : "success");
      else if (result.warnings.length) notify(result.warnings.join(" "), "warning");
    } catch { if (topBarActive.current) notify("Export completion could not be confirmed. Check the destination before trying again.", "error"); }
    finally { if (topBarActive.current) setExportPending(false); }
  };

  useLayoutEffect(() => {
    if (exportOpening && exportOpeningRef.current === exportOpening) exportMenuRef.current
      ?.querySelector<HTMLElement>('select, button:not(:disabled)')
      ?.focus();
  }, [exportOpening, exportOpeningRef]);

  useEffect(() => {
    if (!exportOpening) return;
    const onPointerDown = (event: PointerEvent) => {
      if (exportOpeningRef.current === exportOpening && !exportWrapRef.current?.contains(event.target as Node)) setExportOpening(undefined);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (exportOpeningRef.current !== exportOpening || event.defaultPrevented || event.isComposing || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
      if (event.key !== "Escape") return;
      if (!exportWrapRef.current?.contains(event.target as Node)) return;
      event.preventDefault(); event.stopImmediatePropagation(); setExportOpening(undefined); exportButtonRef.current?.focus();
    };
    window.addEventListener("pointerdown", onPointerDown); window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown); window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [exportOpening, exportOpeningRef, setExportOpening]);

  const waiting = snapshot?.jobs.filter(job => job.status === "waiting-for-user").length ?? 0;
  const agents = snapshot?.mcp.sessions.length ?? 0;
  const agentLabel = waiting ? `Review ${waiting} request${waiting === 1 ? "" : "s"}` : agents ? `${agents} agent${agents === 1 ? "" : "s"}` : "Agents";
  const commands: StudioCommand[] = [
    ...newDocumentDefinitions.map(entry => ({ label: "New " + entry.label, group: "File", icon: entry.icon, run: () => setCreating(entry.kind) })),
    { label: "Open document", group: "File", icon: FolderOpen, run: () => void open() },
    { label: "Import artwork", group: "File", icon: Upload, run: () => void chooseImport("artwork") },
    { label: "Slice a sprite sheet", group: "File", icon: Grid3X3, run: () => void chooseImport("sprite-sheet") },
    { label: "Save", group: "File", icon: Save, run: () => void save() },
    { label: "Save as…", group: "File", icon: Save, run: () => void save(true) },
    { label: "Export…", group: "File", icon: Download, keywords: "png svg gif jpg webp jpeg pdf sprite sheet apng tiled psd", run: toggleExport },
    { label: "Fit canvas", group: "View", icon: Maximize, keywords: "zoom center", run: () => useEditorStore.getState().canvasView?.center(false) },
    { label: "Actual size", group: "View", icon: Scan, keywords: "zoom 100% 1:1", run: () => useEditorStore.getState().canvasView?.center(true) },
    { label: "Toggle inspector", group: "View", icon: PanelRight, run: onToggleInspector },
    { label: "Light theme", group: "Appearance", icon: SunMedium, run: () => { globalThis.document.documentElement.style.colorScheme = "light"; } },
    { label: "Dark theme", group: "Appearance", icon: Moon, run: () => { globalThis.document.documentElement.style.colorScheme = "dark"; } },
    { label: "Follow system theme", group: "Appearance", icon: PanelRight, run: () => { globalThis.document.documentElement.style.colorScheme = ""; } },
    { label: "Keyboard shortcuts", group: "View", icon: Keyboard, keys: "F1", run: onOpenShortcuts },
    { label: "Agent activity and setup", group: "View", icon: Bot, keywords: "connect mcp approvals history checkpoints", run: onOpenAgentActivity },
  ];
  if (canUndo) commands.push({ label: "Undo", group: "Edit", icon: Undo2, run: () => void undo() });
  if (canRedo) commands.push({ label: "Redo", group: "Edit", icon: Redo2, run: () => void redo() });
  if (document) {
    for (const tool of toolsFor(document)) {
      const chord = shortcutChordForAction(shortcutPreferences, shortcutActionIdForTool(document.kind, tool.id));
      commands.push({ group: "Tool", label: tool.label, icon: tool.icon, keys: shortcutChordLabel(chord), keywords: tool.id, run: () => {
        const state = useEditorStore.getState();
        if (state.snapshot?.activeDocumentId !== document.id) return;
        state.setTool(tool.id);
        globalThis.document.getElementById("aidraw-canvas")?.focus();
      } });
    }
    for (const panel of ["layers", "assets", "animation"] as const) {
      if (panel === "animation" && document.kind !== "illustration") continue;
      commands.push({ group: "View", label: "Show " + panel, icon: Layers3, run: () => {
        const state = useEditorStore.getState();
        state.setWorkspaceLayoutPreferences({ ...state.workspaceLayoutPreferences, inspectorPanel: panel, inspectorCollapsed: false });
        focusActiveInspectorTab();
      } });
    }
    for (const tab of snapshot?.documents ?? []) {
      commands.push({ group: "Document", label: tab.name, icon: Frame, run: () => void useEditorStore.getState().activate(tab.id) });
    }
  }

  return (
    <header className="topbar">
      <div className="brand" aria-label="AIDraw">
        <svg className="studio-mark" viewBox="0 0 30 30" fill="none" aria-hidden="true">
          <path fill="#74d9ff" d="M3 25 13 4h6l-9 21z"/><path fill="#7394ff" d="M16 11 19 4l9 21h-7z"/>
          <path fill="white" d="m12 21 3-6 3 6z"/>
        </svg>
        <span className="brand-name">AIDraw</span>
      </div>
      <div className="file-actions">
        <button
          className="icon-button"
          title="Open (Ctrl+O)"
          aria-label="Open document"
          aria-keyshortcuts="Control+O"
          onClick={() => void open()}
        >
          <FolderOpen size={17} />
        </button>
        <button
          className="icon-button"
          title="Import artwork"
          aria-label="Import artwork"
          aria-disabled={importPending || Boolean(spriteSheetSelection)}
          aria-busy={importPending}
          onClick={() => void chooseImport("artwork")}
        >
          <Upload size={16} />
        </button>
        <button className="icon-button" title="Slice a sprite-sheet image" aria-label="Slice a sprite-sheet image" aria-disabled={importPending || Boolean(spriteSheetSelection)} aria-busy={importPending} onClick={() => void chooseImport("sprite-sheet")}><Grid3X3 size={16} /></button>
        <button
          className="icon-button"
          title="Save (Ctrl+S)"
          aria-label="Save document"
          aria-keyshortcuts="Control+S"
          onClick={() => void save()}
        >
          <Save size={17} />
        </button>
        <span className="toolbar-separator" />
        <button
          className="icon-button"
          disabled={!canUndo}
          title="Undo my action (Ctrl+Z)"
          aria-label="Undo my action"
          aria-keyshortcuts="Control+Z"
          onClick={() => void undo()}
        >
          <Undo2 size={17} />
        </button>
        <button
          className="icon-button"
          disabled={!canRedo}
          title="Redo my action (Ctrl+Y)"
          aria-label="Redo my action"
          aria-keyshortcuts="Control+Y"
          onClick={() => void redo()}
        >
          <Redo2 size={17} />
        </button>
      </div>
      {spriteSheetSelection && <SpriteSheetImportDialog key={spriteSheetSelection.id} selection={spriteSheetSelection} onClose={() => setSpriteSheetSelection((current) => current === spriteSheetSelection ? undefined : current)} />}
      <DocumentTabs creating={creating} setCreating={setCreating} />
      <div className="topbar-right">
        <CommandMenu key={document?.id} commands={commands} />
        <button
          id="inspector-toggle-button"
          type="button"
          className="icon-button"
          title={`${inspectorCollapsed ? "Open" : "Collapse"} inspector (${shortcutChordLabel(inspectorShortcut)})`}
          aria-label={`${inspectorCollapsed ? "Open" : "Collapse"} inspector sidebar`}
          aria-keyshortcuts={shortcutAriaKeyShortcuts(inspectorShortcut)}
          aria-controls="inspector-sidebar"
          aria-expanded={!inspectorCollapsed}
          onClick={onToggleInspector}
        >
          <PanelRight size={16} />
        </button>
        <button
          type="button"
          className="icon-button"
          title="Keyboard shortcuts (F1 or ?)"
          aria-label="Keyboard shortcuts"
          aria-keyshortcuts="F1 ?"
          onClick={onOpenShortcuts}
        >
          <Keyboard size={16} />
        </button>
        <button
          className={waiting ? "agent-pill needs-review" : "agent-pill"}
          aria-label={waiting ? agentLabel : "Open agent activity"}
          title={waiting ? agentLabel : "Agent activity and setup"}
          onClick={onOpenAgentActivity}
        >
          <Bot size={15} />
          <span aria-live="polite">{agentLabel}</span>
        </button>
        <div className="export-menu-wrap" ref={exportWrapRef} onBlur={(event) => {
          if (canEditExport() && !event.currentTarget.contains(event.relatedTarget)) setExportOpening(undefined);
        }}>
          <button
            ref={exportButtonRef}
            className="icon-button"
            title="Export"
            aria-label="Export document"
            aria-haspopup="dialog"
            aria-expanded={exporting}
            aria-controls={exportMenuId}
            disabled={!document}
            aria-disabled={exportPending || !document}
            aria-busy={exportPending}
            onClick={toggleExport}
          >
            <Download size={16} /><span>Export</span>
          </button>
          {exporting && (
            <div
              id={exportMenuId}
              ref={exportMenuRef}
              className="export-menu popover"
              role="dialog"
              aria-label="Export active document"
            >
              <div className="popover-title">Export active document</div>
              {document?.kind === "pixel" && (
                <label className="export-scale-control">
                  <span>
                    <strong>Pixel scale</strong>
                    <small>Nearest-neighbor</small>
                  </span>
                  <select
                    aria-label="Pixel export scale"
                    value={exportScale}
                    ref={(source) => { if (source) exportScaleSourceRef.current = { source, lease: exportFieldLease }; else if (exportScaleSourceRef.current?.lease === exportFieldLease) exportScaleSourceRef.current = undefined; }}
                    onChange={(event) => { if (event?.defaultPrevented) return; if (!event.currentTarget.isConnected || exportScaleSourceRef.current?.source !== event.currentTarget || exportScaleSourceRef.current?.lease !== exportFieldLease) return; if (canEditExport()) setExportScale(Number(event.currentTarget.value)); }}
                  >
                    <option value={1}>1× Native</option>
                    <option value={2}>2×</option>
                    <option value={4}>4×</option>
                    <option value={8}>8× Presentation</option>
                    <option value={12}>12× Presentation</option>
                    <option value={16}>16×</option>
                  </select>
                </label>
              )}
              {exportSprite && exportTagSpans.length > 0 && <label className="export-scale-control"><span><strong>Animation range</strong><small>One exact tag · GIF, APNG, sheet</small></span><select aria-label="Animation export range" disabled={Boolean(selectedExportCycle)} value={exportTagId ?? ""} ref={(source) => { if (source) exportTagSourceRef.current = { source, lease: exportFieldLease }; else if (exportTagSourceRef.current?.lease === exportFieldLease) exportTagSourceRef.current = undefined; }} onChange={(event) => { if (event?.defaultPrevented) return; if (!event.currentTarget.isConnected || exportTagSourceRef.current?.source !== event.currentTarget || exportTagSourceRef.current?.lease !== exportFieldLease) return; if (canEditExport()) { setExportTagSelection(event.currentTarget.value && document ? { documentId: document.id, spriteId: exportSprite.id, tagId: event.currentTarget.value } : undefined); setExportCycleSelection(undefined); } }}><option value="">Full timeline</option>{exportTagSpans.map((span) => <option key={span.tag.id} value={span.tag.id}>{span.tag.name} · tag {span.order + 1} · F{span.fromIndex + 1}–F{span.toIndex + 1} · {span.tag.direction}</option>)}</select></label>}
              {exportSprite && document?.kind === "pixel" && document.paletteCycles.length > 0 && <label className="export-scale-control"><span><strong>Palette-cycle output</strong><small>{selectedExportCycle && selectedExportCycle.stepMs % 10 !== 0 ? "APNG/sheet exact · GIF needs 10 ms steps" : "GIF/APNG/sheet · active frame"}</small></span><select aria-label="Palette-cycle export" value={selectedExportCycle?.id ?? ""} ref={(source) => { if (source) exportCycleSourceRef.current = { source, lease: exportFieldLease }; else if (exportCycleSourceRef.current?.lease === exportFieldLease) exportCycleSourceRef.current = undefined; }} onChange={(event) => { if (event?.defaultPrevented) return; if (!event.currentTarget.isConnected || exportCycleSourceRef.current?.source !== event.currentTarget || exportCycleSourceRef.current?.lease !== exportFieldLease) return; if (canEditExport()) { setExportCycleSelection(event.currentTarget.value && document ? { documentId: document.id, spriteId: exportSprite.id, cycleId: event.currentTarget.value } : undefined); if (event.currentTarget.value) setExportTagSelection(undefined); } }}><option value="">Timeline or tag animation</option>{document.paletteCycles.map((cycle) => <option key={cycle.id} value={cycle.id}>{cycle.name} · {cycle.toIndex - cycle.fromIndex + 1} steps · {cycle.stepMs} ms</option>)}</select></label>}
              {exportChoices.map((format) => {
                const scalable =
                  document?.kind === "pixel" &&
                  !["psd", "tiled-json", "tiled-xml"].includes(format);
                const scale = scalable ? exportScale : 1;
                return (
                  <button
                    key={format}
                    disabled={Boolean(selectedExportCycle && (!['gif', 'apng', 'sprite-sheet'].includes(format) || (format === "gif" && selectedExportCycle.stepMs % 10 !== 0)))}
                    title={selectedExportCycle && !['gif', 'apng', 'sprite-sheet'].includes(format) ? "Palette-cycle output is available only for GIF, APNG, and sprite sheet." : undefined}
                    onClick={() => void runExport(format as Parameters<typeof window.aidraw.exportActiveDocument>[0])}
                  >
                    <span>{format.replace("-", " ").toUpperCase()}</span>
                    {selectedExportCycle && ["gif", "apng", "sprite-sheet"].includes(format) ? <small>{selectedExportCycle.name}</small> : scale > 1 && <small>{scale}×</small>}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </header>
  );
}

export function ToolRail({ document }: { document: AIDrawDocument }) {
  const selectedTool = useEditorStore((state) => state.selectedTool);
  const setTool = useEditorStore((state) => state.setTool);
  const shortcutPreferences = useEditorStore((state) => state.shortcutPreferences);
  const mode = document.kind;
  const enabledTools = toolsFor(document);
  const [focusedToolId, setFocusedToolId] = useState<EditorTool>(selectedTool);
  const rovingToolId = enabledTools.some((tool) => tool.id === focusedToolId)
    ? focusedToolId
    : enabledTools.some((tool) => tool.id === selectedTool)
      ? selectedTool
      : enabledTools[0].id;

  useEffect(() => {
    let active = true;
    const onKey = (event: KeyboardEvent) => {
      if (!active || event.defaultPrevented || event.isComposing) return;
      if (
        globalThis.document.querySelector('[aria-modal="true"]') ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        event.target instanceof HTMLInputElement ||
        event.target instanceof HTMLTextAreaElement ||
        event.target instanceof HTMLSelectElement ||
        (event.target instanceof HTMLElement && event.target.isContentEditable)
      )
        return;
      const action = shortcutActionForEvent(shortcutPreferences, event, mode, "tool");
      const match = enabledTools.find((tool) => action?.kind === "tool" && tool.id === action.toolId);
      if (match) {
        setFocusedToolId(match.id);
        setTool(match.id);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      active = false;
      window.removeEventListener("keydown", onKey);
    };
  }, [mode, setTool, shortcutPreferences, enabledTools]);

  const handleToolRailKeys = (event: React.KeyboardEvent<HTMLElement>) => {
    if (event.defaultPrevented || event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>(".tool-button:not(:disabled)")];
    const currentIndex = buttons.indexOf(event.target as HTMLButtonElement);
    const nextIndex = toolRailFocusIndex(event.key, currentIndex, buttons.length);
    if (nextIndex === undefined) return;
    event.preventDefault();
    event.stopPropagation();
    setFocusedToolId(enabledTools[nextIndex].id);
    buttons[nextIndex].focus();
  };

  return (
    <aside className="tool-rail" role="toolbar" aria-orientation="vertical" aria-label={`${document.kind} tools`} onKeyDown={handleToolRailKeys}>
      {enabledTools.map((tool, index) => {
        const IconComponent = tool.icon;
        const shortcutActionId = shortcutActionIdForTool(mode, tool.id);
        const shortcutChord = shortcutChordForAction(shortcutPreferences, shortcutActionId);
        const divider =
          index === COMMON_TOOL_COUNT ||
          (document.kind === "illustration" && index === 8);
        return (
          <div key={tool.id} className={divider ? "tool-divider" : undefined}>
            <button
              className={`tool-button ${selectedTool === tool.id ? "is-active" : ""}`}
              onClick={() => setTool(tool.id)}
              title={`${tool.label} (${shortcutChordLabel(shortcutChord)})`}
              aria-label={tool.label}
              aria-keyshortcuts={shortcutAriaKeyShortcuts(shortcutChord)}
              aria-pressed={selectedTool === tool.id}
              tabIndex={rovingToolId === tool.id ? 0 : -1}
              onFocus={() => setFocusedToolId(tool.id)}
            >
              <IconComponent size={19} strokeWidth={1.8} />
            </button>
          </div>
        );
      })}
    </aside>
  );
}

function BrushPresetDialog({
  initial,
  canDelete,
  onSave,
  onDelete,
  onClose,
}: {
  initial: RasterBrushPreset;
  canDelete: boolean;
  onSave: (preset: RasterBrushPreset) => Promise<boolean>;
  onDelete: () => Promise<boolean>;
  onClose: () => void;
}) {
  const fields = [
    { key: "size", label: "Default size", min: 1, max: 500, step: 1 },
    { key: "opacity", label: "Opacity", min: 0.01, max: 1 },
    { key: "flow", label: "Flow", min: 0.01, max: 1 },
    { key: "hardness", label: "Hardness", min: 0, max: 1 },
    { key: "spacing", label: "Spacing × size", min: 0.01, max: 4 },
    { key: "stabilization", label: "Stabilization", min: 0, max: 1 },
    { key: "scatter", label: "Scatter", min: 0, max: 2 },
    { key: "sizeJitter", label: "Size jitter", min: 0, max: 1 },
    { key: "opacityJitter", label: "Opacity jitter", min: 0, max: 1 },
    { key: "angle", label: "Angle", min: -180, max: 180, step: 1 },
    { key: "roundness", label: "Roundness", min: 0.05, max: 1 },
    { key: "wetness", label: "Wetness", min: 0, max: 1 },
    { key: "granulation", label: "Granulation", min: 0, max: 1 },
  ] as const;
  type NumberKey = typeof fields[number]["key"];
  type NumberDrafts = Partial<Record<NumberKey, string>>;
  const [preset, setPreset, presetRef] = usePointerState(structuredClone(initial));
  const [numbers, setNumbers, numbersRef] = usePointerState<NumberDrafts>({});
  const [pending, setPending, pendingRef] = usePointerState<"save" | "delete" | undefined>(undefined);
  const [error, setError] = useState<string>();
  const active = useRef(true);
  useLayoutEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  const close = () => { if (active.current) { active.current = false; onClose(); } };
  const available = () => active.current && !pendingRef.current;
  const numberValue = (recipe: RasterBrushPreset, key: NumberKey) =>
    key === "size" || key === "opacity" || key === "flow" || key === "hardness" ? recipe[key] : recipe.dynamics[key];
  const parseDraft = (recipe: RasterBrushPreset, drafts: NumberDrafts): { preset?: RasterBrushPreset; error?: string; field?: NumberKey | "name" } => {
    const next = { ...recipe, name: recipe.name.trim(), dynamics: { ...recipe.dynamics } };
    if (!next.name || next.name.length > 200) return { error: "Name must contain 1–200 characters.", field: "name" };
    for (const { key, label, min, max } of fields) {
      const text = drafts[key] ?? String(numberValue(recipe, key));
      const value = Number(text);
      if (!text.trim() || !Number.isFinite(value) || value < min || value > max) return { error: `${label} must be a number from ${min} to ${max}.`, field: key };
      if (key === "size" || key === "opacity" || key === "flow" || key === "hardness") next[key] = value;
      else next.dynamics[key] = value;
    }
    if (!CanvasOperationSchema.safeParse({ kind: "illustration.brush-presets.replace", presets: [next] }).success) return { error: "The brush recipe is invalid. Check its settings before saving." };
    return { preset: next };
  };
  const validation = parseDraft(preset, numbers);
  const confirm = async (action: "save" | "delete") => {
    if (!available() || (action === "delete" && !canDelete)) return;
    const current = action === "save" ? parseDraft(presetRef.current, numbersRef.current) : undefined;
    if (current && !current.preset) { setError(current.error); return; }
    setPending(action); setError(undefined);
    try {
      const applied = action === "save" ? await onSave(current!.preset!) : await onDelete();
      if (!active.current) return;
      if (applied) close();
      else setError("The brush preset change was not applied. Your draft is retained.");
    } catch {
      if (active.current) setError("The brush preset change could not be confirmed. Check the current library before trying again.");
    } finally { if (active.current) setPending(undefined); }
  };
  return (
    <EditorDialog title={canDelete ? "Edit custom brush" : "Create custom brush"} description="The complete dab recipe is stored with every stroke, so headless export and replay stay reproducible." className="brush-preset-dialog" onClose={close}>
      <form noValidate aria-busy={Boolean(pending)} onSubmit={(event) => { if (event.defaultPrevented) return; event.preventDefault(); void confirm("save"); }}>
        <div className="entry-dialog-body brush-preset-grid">
          <label className="dialog-field brush-name-field"><span>Name</span><input autoFocus maxLength={200} value={preset.name} readOnly={Boolean(pending)} aria-invalid={validation.field === "name"} onChange={(event) => { if (available()) { setPreset((current) => ({ ...current, name: event.target.value })); setError(undefined); } }} /></label>
          <label className="dialog-field"><span>Tip</span><select value={preset.dynamics.tip} disabled={Boolean(pending)} onChange={(event) => { if (available()) { setPreset((current) => ({ ...current, dynamics: { ...current.dynamics, tip: event.target.value as RasterBrushPreset["dynamics"]["tip"] } })); setError(undefined); } }}><option value="round">Round</option><option value="flat">Flat</option><option value="chalk">Chalk</option><option value="watercolor">Watercolor</option></select></label>
          {fields.map((field) => <label key={field.key} className="dialog-field">
            <span>{field.label}</span>
            <input type="number" min={field.min} max={field.max} step={"step" in field ? field.step : 0.01} value={numbers[field.key] ?? String(numberValue(preset, field.key))} readOnly={Boolean(pending)} aria-invalid={validation.field === field.key} onChange={(event) => { if (available()) { setNumbers((current) => ({ ...current, [field.key]: event.target.value })); setError(undefined); } }} />
          </label>)}
          {(validation.error ?? error) && <p className="entry-dialog-error brush-name-field" role="alert">{validation.error ?? error}</p>}
        </div>
        <footer className="modal-footer brush-preset-footer">
          {canDelete && <button type="button" className="danger-button" aria-disabled={Boolean(pending)} onClick={(event) => { if (event?.defaultPrevented) return; void confirm("delete"); }}>{pending === "delete" ? "Deleting…" : "Delete preset"}</button>}
          <span />
          <button type="button" className="secondary-modal-button" onClick={(event) => { if (event?.defaultPrevented) return; close(); }}>Cancel</button>
          <button type="submit" className="primary-modal-button" aria-disabled={Boolean(pending) || !validation.preset}>{pending === "save" ? "Saving…" : "Save preset"}</button>
        </footer>
      </form>
    </EditorDialog>
  );
}

function ContextBar({ document, compact }: { document: AIDrawDocument; compact: boolean }) {
  const tool = useEditorStore((state) => state.selectedTool);
  const selected = useEditorStore((state) => state.selectedEntityIds.length);
  const size = useEditorStore((state) => state.brushSize);
  const setSize = useEditorStore((state) => state.setBrushSize);
  const brushPreset = useEditorStore((state) => state.brushPreset);
  const setBrushPreset = useEditorStore((state) => state.setBrushPreset);
  const opacity = useEditorStore((state) => state.opacity);
  const setOpacity = useEditorStore((state) => state.setOpacity);
  const primary = useEditorStore((state) => state.primaryColor);
  const secondary = useEditorStore((state) => state.secondaryColor);
  const setColor = useEditorStore((state) => state.setColor);
  const setSecondary = useEditorStore((state) => state.setSecondaryColor);
  const orderedDitherPreferences = useEditorStore((state) => state.orderedDitherPreferences);
  const setOrderedDitherPreferences = useEditorStore((state) => state.setOrderedDitherPreferences);
  const { matrixSize: ditherMatrixSize, coverage: ditherCoverage, phaseX: ditherPhaseX, phaseY: ditherPhaseY } = orderedDitherPreferences.current;
  const [ditherPhaseDraftState, setDitherPhaseDraftState, ditherPhaseDraftStateRef] = usePointerState<Record<'phaseX' | 'phaseY', OrderedDitherPhaseDraft>>({
    phaseX: createOrderedDitherPhaseDraft(ditherPhaseX, ditherMatrixSize),
    phaseY: createOrderedDitherPhaseDraft(ditherPhaseY, ditherMatrixSize),
  });
  const ditherPhaseDrafts = {
    phaseX: reconcileOrderedDitherPhaseDraft(ditherPhaseDraftState.phaseX, ditherPhaseX, ditherMatrixSize),
    phaseY: reconcileOrderedDitherPhaseDraft(ditherPhaseDraftState.phaseY, ditherPhaseY, ditherMatrixSize),
  };
  const ditherMixIndex = useEditorStore((state) => state.ditherMixIndex);
  const setDitherMixIndex = useEditorStore((state) => state.setDitherMixIndex);
  const currentPixelIndex = useEditorStore((state) => state.pixelIndex);
  const canvasAnimation = useEditorStore((state) => state.canvasAnimation);
  const foregroundInputRef = useRef<HTMLInputElement>(null);
  const foregroundFocusHandlers = useRetiredInputFocus(JSON.stringify([document.id, document.kind]), foregroundInputRef);
  const apply = useEditorStore((state) => state.apply);
  const notify = useEditorStore((state) => state.notify);
  const { queueImportedBrushChoice, cancelImportedBrushChoice } = useImportedBrushChoice(document);
  const [brushEditor, setBrushEditor, brushEditorRef] = usePointerState<{
    preset: RasterBrushPreset; existing: boolean; openingId: string;
    sourceDocumentId: string; sourceRevision: number; sourcePresets: RasterBrushPreset[];
  } | undefined>(undefined);
  const [brushLibraryOpen, setBrushLibraryOpen, brushLibraryOpenRef] = usePointerState<{
    openingId: string; documentId: string; pending: boolean;
  } | undefined>(undefined);
  useLayoutEffect(() => {
    setBrushEditor(undefined);
    setBrushLibraryOpen(undefined);
    return () => { brushEditorRef.current = undefined; brushLibraryOpenRef.current = undefined; };
  }, [document.id, document.kind, brushEditorRef, setBrushEditor, brushLibraryOpenRef, setBrushLibraryOpen]);
  const [ditherPresetsOpen, setDitherPresetsOpen] = useState(false);
  const currentAsset = document.kind === "pixel" ? document.pixelAssets[document.activeAssetId] : undefined;
  const isBrush = [
    "pen",
    "pencil",
    "brush",
    "eraser",
    "line",
    "rectangle",
    "ellipse",
    "polygon",
    "star",
    "dither",
    "lighten",
    "darken",
  ].includes(tool);

  const customBrushes = document.kind === "illustration" ? document.brushPresets ?? [] : [];
  const activeCustomBrush = customBrushes.find((preset) => preset.id === brushPreset);
  const chooseBrush = (id: string) => {
    const preset = resolveRasterBrushPreset(id, customBrushes);
    cancelImportedBrushChoice();
    setBrushPreset(id); setSize(preset.size); setOpacity(preset.opacity);
  };
  const openBrushEditor = () => {
    if (document.kind !== "illustration" || useEditorStore.getState().snapshot?.activeDocument?.id !== document.id) return;
    cancelImportedBrushChoice();
    const source = structuredClone(resolveRasterBrushPreset(brushPreset, customBrushes));
    setBrushEditor({
      preset: activeCustomBrush ? source : { ...source, id: createId("brush-preset"), name: `${source.name} custom` },
      existing: Boolean(activeCustomBrush), openingId: createId("brush-dialog"),
      sourceDocumentId: document.id, sourceRevision: document.revision, sourcePresets: structuredClone(customBrushes),
    });
  };
  const updateDitherConfiguration = (update: Partial<OrderedDitherConfiguration>): boolean => {
    const orderedDitherPreferences = useEditorStore.getState().orderedDitherPreferences;
    try {
      setOrderedDitherPreferences(withOrderedDitherConfiguration(orderedDitherPreferences, update));
      return true;
    } catch (error) {
      notify(error instanceof Error ? error.message : "The ordered dither setting is invalid.", "warning");
      return false;
    }
  };
  const setDitherPhaseDraft = (axis: 'phaseX' | 'phaseY', value: string) => {
    const latest = useEditorStore.getState().orderedDitherPreferences.current;
    setDitherPhaseDraftState((current) => ({
      ...current,
      [axis]: withOrderedDitherPhaseDraftText(
        reconcileOrderedDitherPhaseDraft(
          current[axis],
          latest[axis],
          latest.matrixSize,
        ),
        value,
      ),
    }));
  };
  const resetDitherPhaseDraft = (axis: 'phaseX' | 'phaseY') => {
    const latest = useEditorStore.getState().orderedDitherPreferences.current;
    setDitherPhaseDraftState((current) => ({
      ...current,
      [axis]: createOrderedDitherPhaseDraft(
        latest[axis],
        latest.matrixSize,
      ),
    }));
  };
  const commitDitherPhase = (axis: 'phaseX' | 'phaseY') => {
    const orderedDitherPreferences = useEditorStore.getState().orderedDitherPreferences;
    try {
      const result = commitOrderedDitherPhaseDraft(orderedDitherPreferences, axis, ditherPhaseDraftStateRef.current[axis]);
      setDitherPhaseDraftState((current) => ({ ...current, [axis]: result.draft }));
      if (result.status === 'invalid') {
        notify(result.message, 'warning');
      } else if (result.status === 'committed'
        && !orderedDitherConfigurationsEqual(result.preferences.current, orderedDitherPreferences.current)) {
        setOrderedDitherPreferences(result.preferences);
      }
    } catch (error) {
      resetDitherPhaseDraft(axis);
      notify(error instanceof Error ? error.message : 'The ordered dither phase is invalid.', 'warning');
    }
  };
  const saveDitherPreset = (name: string): boolean => {
    const orderedDitherPreferences = useEditorStore.getState().orderedDitherPreferences;
    try {
      setOrderedDitherPreferences(withSavedOrderedDitherPreset(orderedDitherPreferences, { id: createId("dither-preset"), name }));
      return true;
    } catch (error) {
      notify(error instanceof Error ? error.message : "The ordered dither preset could not be saved.", "warning");
      return false;
    }
  };
  const applyDitherPreset = (presetId: string) => {
    const orderedDitherPreferences = useEditorStore.getState().orderedDitherPreferences;
    try { setOrderedDitherPreferences(withAppliedOrderedDitherPreset(orderedDitherPreferences, presetId)); }
    catch (error) { notify(error instanceof Error ? error.message : "The ordered dither preset could not be applied.", "warning"); }
  };
  const deleteDitherPreset = (presetId: string) => {
    const orderedDitherPreferences = useEditorStore.getState().orderedDitherPreferences;
    try { setOrderedDitherPreferences(withoutOrderedDitherPreset(orderedDitherPreferences, presetId)); }
    catch (error) { notify(error instanceof Error ? error.message : "The ordered dither preset could not be deleted.", "warning"); }
  };
  const activeDitherPreset = orderedDitherPreferences.activePresetId === null
    ? undefined
    : orderedDitherPreferences.presets.find((preset) => preset.id === orderedDitherPreferences.activePresetId);

  return (
    <>
    <section className="context-bar" aria-label="Active tool settings">
      <OptionsStrip label="tool settings">
      <span className="context-tool-name">
        {currentAsset?.type === "tilemap" && tool === "pencil" ? "Tile pencil" : toolsFor(document).find(
          (entry) => entry.id === tool,
        )?.label ?? tool}
      </span>
      {isBrush && (
        <>
          <label className="compact-field">
            <span>Size</span>
            <input
              type="number"
              min="1"
              max={document.kind === "pixel" ? 64 : 500}
              value={size}
              onChange={(event) => setSize(Number(event.target.value))}
            />
          </label>
          {document.kind === "illustration" &&
            (tool === "brush" || tool === "eraser") && (
              <label className="compact-field brush-preset">
                <span>Preset</span>
                <select
                  value={tool === "eraser" ? "eraser" : brushPreset}
                  disabled={tool === "eraser"}
                  onChange={(event) => chooseBrush(event.target.value)}
                >
                  <option value="hard-round">Hard round</option>
                  <option value="soft-round">Soft round</option>
                  <option value="pencil">Pencil</option>
                  <option value="marker">Marker</option>
                  <option value="airbrush">Airbrush</option>
                  <option value="watercolor">Watercolor wash</option>
                  <option value="eraser">Eraser</option>
                  {customBrushes.length > 0 && <optgroup label="Custom brushes">{customBrushes.map((preset) => <option key={preset.id} value={preset.id}>{preset.name}</option>)}</optgroup>}
                </select>
              </label>
            )}
          {document.kind === "illustration" && tool === "brush" && <><button type="button" className="context-action-button" onClick={openBrushEditor}>{activeCustomBrush ? "Edit preset" : "Customize"}</button><button type="button" className="context-action-button" onClick={() => {
            const state = useEditorStore.getState(), active = state.snapshot?.activeDocument;
            if (active?.kind !== "illustration" || active.id !== document.id || state.selectedTool !== "brush") return;
            cancelImportedBrushChoice();
            setBrushLibraryOpen({ openingId: createId("brush-library-dialog"), documentId: document.id, pending: false });
          }}>Brush library</button></>}
          {document.kind === "illustration" && (
            <label className="range-field">
              <span>Opacity</span>
              <input
                type="range"
                min="1"
                max="100"
                value={Math.round(opacity * 100)}
                onChange={(event) =>
                  setOpacity(Number(event.target.value) / 100)
                }
              />
              <output>{Math.round(opacity * 100)}%</output>
            </label>
          )}
          {currentAsset?.type !== "tilemap" && <div className="color-pair" title="Foreground and background colors">
            <ForegroundColorInput document={document} primaryColor={primary} pixelIndex={currentPixelIndex} animation={canvasAnimation} inputRef={foregroundInputRef} focusHandlers={foregroundFocusHandlers} setColor={setColor} apply={apply} />
            <input
              aria-label="Background color"
              type="color"
              value={secondary.slice(0, 7)}
              onChange={(event) => setSecondary(event.target.value)}
            />
          </div>}
          {document.kind === "pixel" && tool === "dither" && <>
            <label className="compact-field"><span>Matrix</span><select aria-label="Ordered dither matrix" value={ditherMatrixSize} onChange={(event) => updateDitherConfiguration({ matrixSize: Number(event.target.value) as 2 | 4 | 8 })}><option value={2}>2×2</option><option value={4}>4×4</option><option value={8}>8×8</option></select></label>
            <label className="range-field"><span>Mix</span><input aria-label="Ordered dither coverage" type="range" min="0" max="100" value={Math.round(ditherCoverage * 100)} onChange={(event) => updateDitherConfiguration({ coverage: Number(event.target.value) / 100 })} /><output>{Math.round(ditherCoverage * 100)}%</output></label>
            <OrderedDitherPhaseInput axis="X" draft={ditherPhaseDrafts.phaseX.text} onDraftChange={(value) => setDitherPhaseDraft('phaseX', value)} onCommit={() => commitDitherPhase('phaseX')} onCancel={() => resetDitherPhaseDraft('phaseX')} />
            <OrderedDitherPhaseInput axis="Y" draft={ditherPhaseDrafts.phaseY.text} onDraftChange={(value) => setDitherPhaseDraft('phaseY', value)} onCommit={() => commitDitherPhase('phaseY')} onCancel={() => resetDitherPhaseDraft('phaseY')} />
            <label className="compact-field"><span>Base</span><select value={Math.min(ditherMixIndex, document.palette.length - 1)} onChange={(event) => setDitherMixIndex(Number(event.target.value))}>{document.palette.map((entry, index) => <option key={entry.id} value={index}>{index}: {entry.name}</option>)}</select></label>
            <button type="button" className="context-action-button" aria-haspopup="dialog" aria-expanded={ditherPresetsOpen} onClick={() => setDitherPresetsOpen(true)}>Dither presets</button>
            <span className="mode-chip">{activeDitherPreset ? activeDitherPreset.name : "Custom"} · mixes into index {currentPixelIndex}</span>
          </>}
        </>
      )}
      {!compact && currentAsset?.type === "tilemap" && tool === "pencil" && <span className="selection-hint">
        {currentAsset.tilesetIds.length ? "Choose a tile below and drag to paint" : "Add tiles below to start painting"}
      </span>}
      {document.kind === "illustration" && tool === "select" && !selected &&
        <span className="selection-hint">Click to select · Shift-click to add to your selection</span>}
      {(document.kind === "illustration" || compact) && <ToolOptionsSlot />}
      </OptionsStrip>
    </section>
    {ditherPresetsOpen && document.kind === "pixel" && <DitherPresetDialog
      preferences={orderedDitherPreferences}
      onSave={saveDitherPreset}
      onApply={applyDitherPreset}
      onDelete={deleteDitherPreset}
      onClose={() => setDitherPresetsOpen(false)}
    />}
    {brushEditor && document.kind === "illustration" && <BrushPresetDialog
      key={brushEditor.openingId}
      initial={brushEditor.preset}
      canDelete={brushEditor.existing}
      onClose={() => setBrushEditor((current) => current === brushEditor ? undefined : current)}
      onSave={async (preset) => {
        const state = useEditorStore.getState(), source = state.snapshot?.activeDocument;
        if (brushEditorRef.current !== brushEditor || source?.kind !== "illustration"
          || source.id !== brushEditor.sourceDocumentId || source.revision !== brushEditor.sourceRevision) return false;
        const normalized = { ...structuredClone(preset), name: preset.name.trim() };
        const presets = brushEditor.existing ? brushEditor.sourcePresets.map((entry) => entry.id === normalized.id ? normalized : entry) : [...brushEditor.sourcePresets, normalized];
        const choice = { tool: state.selectedTool, preset: state.brushPreset, size: state.brushSize, opacity: state.opacity };
        let ownsChoice = true;
        const unsubscribe = useEditorStore.subscribe(() => {
          const next = useEditorStore.getState(), active = next.snapshot?.activeDocument;
          if (active?.kind !== "illustration" || active.id !== source.id || next.selectedTool !== choice.tool
            || next.brushPreset !== choice.preset || next.brushSize !== choice.size || next.opacity !== choice.opacity) ownsChoice = false;
        });
        try {
          const applied = await apply(brushEditor.existing ? "Edit custom brush" : "Create custom brush", [{ kind: "illustration.brush-presets.replace", presets }], brushEditor.sourceDocumentId, brushEditor.sourceRevision);
          const active = useEditorStore.getState().snapshot?.activeDocument;
          const recipeCurrent = active?.kind === "illustration" && active.id === source.id
            && (active.revision === source.revision || active.brushPresets.some((entry) => JSON.stringify(entry) === JSON.stringify(normalized)));
          if (applied && brushEditorRef.current === brushEditor && active?.id === source.id) {
            if (ownsChoice && recipeCurrent) queueImportedBrushChoice(source.id, source.revision, normalized);
            setBrushEditor((current) => current === brushEditor ? undefined : current);
          }
          return applied;
        } finally { unsubscribe(); }
      }}
      onDelete={async () => {
        const state = useEditorStore.getState(), source = state.snapshot?.activeDocument;
        if (brushEditorRef.current !== brushEditor || source?.kind !== "illustration"
          || source.id !== brushEditor.sourceDocumentId || source.revision !== brushEditor.sourceRevision) return false;
        const choice = { tool: state.selectedTool, preset: state.brushPreset, size: state.brushSize, opacity: state.opacity };
        let ownsChoice = true;
        const unsubscribe = useEditorStore.subscribe(() => {
          const next = useEditorStore.getState(), active = next.snapshot?.activeDocument;
          if (active?.kind !== "illustration" || active.id !== source.id || next.selectedTool !== choice.tool
            || next.brushPreset !== choice.preset || next.brushSize !== choice.size || next.opacity !== choice.opacity) ownsChoice = false;
        });
        try {
          const applied = await apply("Delete custom brush", [{ kind: "illustration.brush-presets.replace", presets: brushEditor.sourcePresets.filter((entry) => entry.id !== brushEditor.preset.id) }], brushEditor.sourceDocumentId, brushEditor.sourceRevision);
          const active = useEditorStore.getState().snapshot?.activeDocument;
          const deletionCurrent = active?.kind === "illustration" && active.id === source.id
            && (active.revision === source.revision || (active.revision > source.revision && !active.brushPresets.some((entry) => entry.id === brushEditor.preset.id)));
          if (applied && brushEditorRef.current === brushEditor && active?.id === source.id) {
            if (ownsChoice && deletionCurrent) chooseBrush("hard-round");
            setBrushEditor((current) => current === brushEditor ? undefined : current);
          }
          return applied;
        } finally { unsubscribe(); }
      }}
    />}
    {brushLibraryOpen && brushLibraryOpen.documentId === document.id && document.kind === "illustration" && <BrushLibraryDialog
      key={`${document.id}:brush-library:${brushLibraryOpen.openingId}`}
      document={document}
      onClose={() => setBrushLibraryOpen((current) => current === brushLibraryOpen ? undefined : current)}
      onApply={async (plan) => {
        const state = useEditorStore.getState(), source = state.snapshot?.activeDocument;
        if (brushLibraryOpenRef.current !== brushLibraryOpen || brushLibraryOpen.pending || source?.kind !== "illustration"
          || source.id !== document.id || source.id !== brushLibraryOpen.documentId || source.revision !== document.revision) return false;
        const choice = { tool: state.selectedTool, preset: state.brushPreset, size: state.brushSize, opacity: state.opacity };
        brushLibraryOpen.pending = true;
        let ownsChoice = true;
        const unsubscribe = useEditorStore.subscribe(() => {
          const next = useEditorStore.getState(), active = next.snapshot?.activeDocument;
          if (active?.kind !== "illustration" || active.id !== source.id || next.selectedTool !== choice.tool
            || next.brushPreset !== choice.preset || next.brushSize !== choice.size || next.opacity !== choice.opacity) ownsChoice = false;
        });
        try {
          const applied = await apply(plan.mode === "replace" ? "Replace custom brush library" : "Add custom brush copies", plan.operations, source.id, source.revision);
          const operation = plan.operations[0];
          const imported = operation?.kind === "illustration.brush-presets.replace" ? operation.presets.find((preset) => preset.id === plan.importedIds[0]) : undefined;
          const active = useEditorStore.getState().snapshot?.activeDocument;
          const recipeCurrent = active?.kind === "illustration" && active.id === source.id
            && (active.revision === source.revision || active.brushPresets.some((preset) => JSON.stringify(preset) === JSON.stringify(imported)));
          if (applied && imported && ownsChoice && recipeCurrent && brushLibraryOpenRef.current === brushLibraryOpen) {
            queueImportedBrushChoice(source.id, source.revision, imported);
          }
          return applied;
        } finally { unsubscribe(); brushLibraryOpen.pending = false; }
      }}
    />}
    </>
  );
}

function newIllustrationLayer(
  type: IllustrationLayer["type"],
  number: number,
): IllustrationLayer {
  const timestamp = nowIso();
  const common = {
    id: createId("layer"),
    revision: 0,
    name: `${type === "paint" ? "Paint" : type === "vector" ? "Vector" : "Group"} ${number}`,
    createdAt: timestamp,
    updatedAt: timestamp,
    createdBy: HUMAN_ACTOR.id,
    visible: true,
    locked: false,
    opacity: 1,
    blendMode: "normal" as const,
  };
  if (type === "vector") return { ...common, type, objectIds: [] };
  if (type === "paint")
    return { ...common, type, tileSize: 256, tileAssetIds: {}, strokes: [] };
  return { ...common, type, childIds: [] };
}

function IllustrationLayers({ document }: { document: IllustrationDocument }) {
  const illustrationLayerFiltersExpanded = useEditorStore((state) => state.workspaceLayoutPreferences.illustrationLayerFiltersExpanded ?? true);
  const selected = useEditorStore((state) => state.selectedEntityId);
  const setSelected = useEditorStore((state) => state.setSelectedEntity);
  const selectedObjects = useEditorStore((state) => state.selectedEntityIds);
  const setSelectedObjects = useEditorStore((state) => state.setSelectedEntities);
  const applySelection = useIllustrationSelectionEdit(document, selectedObjects);
  const toggleSelectedObject = useEditorStore(
    (state) => state.toggleSelectedEntity,
  );
  const revealObject = useEditorStore((state) => state.revealEntity);
  const applyTransaction = useEditorStore((state) => state.apply);
  const apply = (label: string, operations: Parameters<typeof applyTransaction>[1]) =>
    applyTransaction(label, operations, document.id, document.revision);
  const notify = useEditorStore((state) => state.notify);
  const [query, setQuery] = useState("");
  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(
    () => new Set(),
  );
  const [renamingObjectId, setRenamingObjectId] = useState<string>();
  const objectListRef = useRef<HTMLDivElement>(null);
  const objectSearchRef = useRef<HTMLInputElement>(null);
  const outlinerSearch = useRef<MenuTypeaheadState>({ query: "", at: 0 });
  const renameFocusReturnRef = useRef<string | undefined>(undefined);
  useLayoutEffect(() => {
    const id = renameFocusReturnRef.current;
    if (renamingObjectId || !id) return;
    renameFocusReturnRef.current = undefined;
    if (window.document.activeElement !== window.document.body) return;
    const button = Array.from(objectListRef.current?.querySelectorAll<HTMLButtonElement>('.object-main') ?? [])
      .find((entry) => entry.dataset.objectId === id);
    (button ?? objectSearchRef.current)?.focus({ preventScroll: true });
  }, [renamingObjectId]);
  const outlinerFocusProps = useRowListFocus(JSON.stringify([document.id, renamingObjectId]),
    selected ? `${Object.hasOwn(document.objects, selected) ? "object" : "layer"}:${selected}` : undefined,
    () => Array.from(objectListRef.current?.querySelectorAll<HTMLButtonElement>(".layer-main, .object-main") ?? [])
      .flatMap((button) => {
        const objectId = button.dataset.objectId; const layerId = button.dataset.layerId;
        if (objectId && Object.hasOwn(document.objects, objectId)) return [{ id: `object:${objectId}`, button }];
        if (layerId && Object.hasOwn(document.layers, layerId)) return [{ id: `layer:${layerId}`, button }];
        return [];
      }));
  const [draggedObjectId, setDraggedObjectId, currentDraggedObjectId] = useSourceDrag<string>(JSON.stringify([document.id, document.revision]));
  const selectionAnchor = useRef<string | undefined>(undefined);
  const objectSiblingMoves = useMemo(() => planIllustrationObjectSiblingMoves(document), [document]);
  const selectedLayer = selected ? document.layers[selected] : undefined;
  const selectedLayerDescendants = selectedLayer ? layerTreeDescendants(document.layers, selectedLayer.id) : new Set<string>();
  const normalizedQuery = query.trim().toLocaleLowerCase();
  useLayoutEffect(() => { outlinerSearch.current = { query: "", at: 0 }; }, [document.id, normalizedQuery, renamingObjectId]);
  const toggleCollapsed = (id: string) =>
    setCollapsedIds((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const flattened = (
    ids: string[],
    depth = 0,
  ): Array<{ layer: IllustrationLayer; depth: number }> =>
    [...ids].reverse().flatMap((id) => {
      const layer = document.layers[id];
      return layer
        ? [
            { layer, depth },
            ...(layer.type === "group" &&
            (normalizedQuery || !collapsedIds.has(layer.id))
              ? flattened(layer.childIds, depth + 1)
              : []),
          ]
        : [];
    });
  const replace = (layer: IllustrationLayer, label: string) =>
    apply(label, [
      {
        kind: "illustration.layer.replace",
        layer,
        expectedRevision: document.layers[layer.id].revision,
      },
    ]);
  const moveSelectedLayerBy = (direction: -1 | 1) => {
    if (!selectedLayer) return;
    const index = layerSiblingMoveIndex(document.layers, document.layerIds, selectedLayer.id, direction);
    if (index !== undefined) return apply("Move layer", [{ kind: "illustration.layer.move", layerId: selectedLayer.id, parentId: selectedLayer.parentId, index, expectedRevision: selectedLayer.revision }]);
  };
  const remove = (layer: IllustrationLayer) => {
    if (!layer.parentId && document.layerIds.length <= 1) {
      notify("An illustration must keep at least one layer.", "warning");
      return;
    }
    try {
      const operations: CanvasOperation[] = layer.type === "vector"
        ? illustrationObjectDeletionOrder(document, layer.objectIds, 255).map((objectId) => ({ kind: "illustration.object.delete", objectId }))
        : [];
      operations.push({ kind: "illustration.layer.delete", layerId: layer.id });
      const removedIds = new Set([layer.id, ...(layer.type === "vector" ? layer.objectIds : [])]);
      void applySelection(`Delete ${layer.name}`, operations, () => {
        if (selectedObjects.some((id) => removedIds.has(id))) setSelectedObjects(selectedObjects.filter((id) => !removedIds.has(id)));
      });
    } catch (error) {
      notify(error instanceof Error ? error.message : String(error), "error");
    }
  };
  const replaceObject = (object: IllustrationObject, label: string) =>
    apply(label, [
      {
        kind: "illustration.object.replace",
        object,
        expectedRevision: document.objects[object.id].revision,
      },
    ]);
  const moveObject = (
    object: IllustrationObject,
    layerId: string,
    index?: number,
    parentGroupId?: string,
    groupIndex?: number,
  ) =>
    void apply(`Move ${object.name}`, [
      {
        kind: "illustration.object.move",
        objectId: object.id,
        layerId,
        index,
        parentGroupId,
        groupIndex,
        expectedRevision: object.revision,
      },
    ]);
  const duplicateObject = (object: IllustrationObject) => {
    try {
      const duplicate = planIllustrationObjectDuplicate(document, object.id);
      void applySelection(`Duplicate ${object.name}`, duplicate.operations, () => setSelectedObjects([duplicate.objectId]));
    } catch (error) {
      notify(error instanceof Error ? error.message : String(error), "error");
    }
  };
  const deleteObject = (object: IllustrationObject) => {
    void applySelection(`Delete ${object.name}`, [
      {
        kind: "illustration.object.delete",
        objectId: object.id,
        expectedRevision: object.revision,
      },
    ], () => {
      if (selectedObjects.includes(object.id)) setSelectedObjects(selectedObjects.filter((objectId) => objectId !== object.id));
    });
  };
  const objectMatches = (objectId: string, visited = new Set<string>()): boolean => {
    if (!normalizedQuery || visited.has(objectId)) return !normalizedQuery;
    visited.add(objectId);
    const object = document.objects[objectId];
    if (!object) return false;
    if (object.id === renamingObjectId) return true;
    if (
      `${object.name} ${object.type}`.toLocaleLowerCase().includes(normalizedQuery)
    )
      return true;
    return (
      object.type === "group" &&
      object.childIds.some((childId) => objectMatches(childId, visited))
    );
  };
  const selectObject = (
    event: React.MouseEvent,
    objectId: string,
    layer: Extract<IllustrationLayer, { type: "vector" }>,
  ) => {
    outlinerSearch.current = { query: "", at: 0 };
    if (event.shiftKey && selectionAnchor.current) {
      const ordered = Array.from(
        objectListRef.current?.querySelectorAll<HTMLButtonElement>(".object-main") ?? [],
      )
        .map((button) => button.dataset.objectId)
        .filter((id): id is string =>
          Boolean(id && Object.hasOwn(document.objects, id) && document.objects[id].layerId === layer.id),
        );
      const from = ordered.indexOf(selectionAnchor.current);
      const to = ordered.indexOf(objectId);
      if (from >= 0 && to >= 0) {
        const range = ordered.slice(Math.min(from, to), Math.max(from, to) + 1);
        setSelectedObjects(
          event.metaKey || event.ctrlKey
            ? [...new Set([...selectedObjects, ...range])]
            : range,
        );
      } else setSelectedObjects([objectId]);
    } else if (event.metaKey || event.ctrlKey) toggleSelectedObject(objectId);
    else setSelectedObjects([objectId]);
    selectionAnchor.current = objectId;
  };
  const navigateOutliner = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    if (event.defaultPrevented || event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.target !== event.currentTarget) return;
    const navigation = ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key);
    if ((navigation || event.key === "F2") && event.shiftKey) return;
    const list = objectListRef.current;
    const live = useEditorStore.getState().snapshot?.activeDocument;
    if (!list?.isConnected || !event.currentTarget.isConnected || live?.kind !== "illustration" || live.id !== document.id || live.revision !== document.revision) return;
    const buttons = Array.from(list.querySelectorAll<HTMLButtonElement>(".layer-main, .object-main"))
      .filter((button) => button.isConnected && (button.dataset.objectId
        ? Object.hasOwn(document.objects, button.dataset.objectId)
        : Boolean(button.dataset.layerId && Object.hasOwn(document.layers, button.dataset.layerId))));
    const index = buttons.indexOf(event.currentTarget);
    if (index < 0) return;
    const objectId = event.currentTarget.dataset.objectId;
    const row = objectId ? document.objects[objectId] : document.layers[event.currentTarget.dataset.layerId!];
    const expandable = row.type === "group" || row.type === "vector";
    const expanded = expandable && (Boolean(normalizedQuery) || !collapsedIds.has(row.id));
    let nextIndex: number | undefined = index; let changeDisclosure = false;
    if (!navigation) {
      if (event.key === "F2") { outlinerSearch.current = { query: "", at: 0 }; return; }
      const match = menuTypeahead(event.key, index, buttons.map((button) => button.dataset.objectId
        ? document.objects[button.dataset.objectId].name : document.layers[button.dataset.layerId!].name), outlinerSearch.current, event.timeStamp);
      outlinerSearch.current = match?.state ?? { query: "", at: 0 };
      if (!match) return;
      nextIndex = match.index;
    } else {
      outlinerSearch.current = { query: "", at: 0 };
      if (event.key === "ArrowRight") {
        if (expandable && !expanded) changeDisclosure = true;
        else if (expanded) {
          const childIndex = buttons.findIndex((button, candidate) => candidate > index && (objectId
            ? row.type === "group" && Boolean(button.dataset.objectId && row.childIds.includes(button.dataset.objectId))
            : row.type === "vector"
              ? Boolean(button.dataset.objectId && document.objects[button.dataset.objectId].layerId === row.id)
              : row.type === "group" && Boolean(button.dataset.layerId && row.childIds.includes(button.dataset.layerId))));
          if (childIndex >= 0) nextIndex = childIndex;
        }
      } else if (event.key === "ArrowLeft") {
        if (expanded && !normalizedQuery) changeDisclosure = true;
        else {
          const parentGroup = objectId ? Object.values(document.objects).find((object) => object.type === "group" && object.childIds.includes(objectId)) : undefined;
          const parentLayerId = objectId ? document.objects[objectId].layerId : document.layers[row.id].parentId;
          const parentIndex = buttons.findIndex((button) => parentGroup ? button.dataset.objectId === parentGroup.id : Boolean(parentLayerId && button.dataset.layerId === parentLayerId));
          if (parentIndex >= 0) nextIndex = parentIndex;
        }
      } else nextIndex = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1
        : Math.max(0, Math.min(buttons.length - 1, index + (event.key === "ArrowDown" ? 1 : -1)));
    }
    event.preventDefault(); event.stopPropagation();
    if (nextIndex === undefined) return;
    const button = buttons[nextIndex];
    if (changeDisclosure) toggleCollapsed(row.id);
    selectionAnchor.current = button.dataset.objectId;
    if (button.dataset.objectId) setSelectedObjects([button.dataset.objectId]);
    else setSelected(button.dataset.layerId);
    button.focus({ preventScroll: true }); button.scrollIntoView({ block: "nearest", inline: "nearest" });
  };
  const dropObject = (
    event: React.DragEvent<HTMLDivElement>,
    target: IllustrationObject,
    targetLayer: Extract<IllustrationLayer, { type: "vector" }>,
  ) => {
    const sourceId = currentDraggedObjectId();
    if (!sourceId) return;
    event.preventDefault();
    event.stopPropagation();
    const source = document.objects[sourceId];
    setDraggedObjectId(undefined);
    if (!source || source.id === target.id) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    const placeVisuallyAbove = event.clientY < bounds.top + bounds.height / 2;
    const targetParent = Object.values(document.objects).find((object) =>
      object.type === "group" && object.layerId === targetLayer.id && object.childIds.includes(target.id),
    );
    if (!(event.altKey && target.type === "group") && targetParent?.type === "group") {
      const siblings = targetParent.childIds.filter((id) => id !== source.id);
      moveObject(source, targetLayer.id,
        source.layerId === targetLayer.id ? targetLayer.objectIds.indexOf(source.id) : targetLayer.objectIds.length,
        targetParent.id, siblings.indexOf(target.id) + (placeVisuallyAbove ? 0 : 1));
      return;
    }
    const targetIndex = targetLayer.objectIds.indexOf(target.id);
    const sourceIndex =
      source.layerId === targetLayer.id
        ? targetLayer.objectIds.indexOf(source.id)
        : -1;
    const targetIndexAfterRemoval =
      sourceIndex >= 0 && sourceIndex < targetIndex
        ? targetIndex - 1
        : targetIndex;
    const index = Math.max(
      0,
      targetIndexAfterRemoval + (placeVisuallyAbove ? 1 : 0),
    );
    moveObject(
      source,
      targetLayer.id,
      index,
      event.altKey && target.type === "group" ? target.id : undefined,
    );
  };
  return (
    <>
      <label className="outliner-search">
        <Search size={14} />
        <input
          type="search"
          value={query}
          placeholder="Filter layers and objects"
          aria-label="Filter layers and objects"
          ref={objectSearchRef}
          onChange={(event) => { if (event?.defaultPrevented) return; return setQuery(event.target.value); }}
        />
        {query && (
          <button
            type="button"
            title="Clear filter"
            aria-label="Clear outliner filter"
            onClick={(event) => { if (event?.defaultPrevented) return; return setQuery(""); }}
          >
            <X size={12} />
          </button>
        )}
      </label>
      <div className="panel-list layer-list" ref={objectListRef} onBlur={(event) => {
        if (!(event.relatedTarget instanceof HTMLElement) || !event.relatedTarget.matches(".layer-main, .object-main") || !event.currentTarget.contains(event.relatedTarget)) outlinerSearch.current = { query: "", at: 0 };
      }}>
        {flattened(document.layerIds).map(({ layer, depth }) => {
          const id = layer.id;
          const layerMatches = `${layer.name} ${layer.type}`
            .toLocaleLowerCase()
            .includes(normalizedQuery);
          const matchingObjects =
            layer.type === "vector" &&
            layer.objectIds.some((objectId) => objectMatches(objectId));
          if (
            normalizedQuery &&
            !layerMatches &&
            !matchingObjects &&
            layer.type !== "group"
          )
            return null;
          const childObjectIds =
            layer.type === "vector"
              ? new Set(
                  layer.objectIds.flatMap((objectId) => {
                    const object = document.objects[objectId];
                    return object?.type === "group" ? object.childIds : [];
                  }),
                )
              : new Set<string>();
          const renderObject = (
            objectId: string,
            objectDepth: number,
            path = new Set<string>(),
          ): React.ReactNode => {
            if (layer.type !== "vector" || path.has(objectId)) return null;
            const object = document.objects[objectId];
            if (!object || object.layerId !== layer.id) return null;
            if (normalizedQuery && !objectMatches(objectId)) return null;
            const nextPath = new Set(path);
            nextPath.add(objectId);
            const moveUp = objectSiblingMoves.get(object.id)?.up;
            const moveDown = objectSiblingMoves.get(object.id)?.down;
            const isGroup = object.type === "group";
            const isCollapsed = collapsedIds.has(object.id);
            const ObjectIcon =
              object.type === "text"
                ? Type
                : object.type === "image"
                  ? Image
                  : object.type === "vector-stroke" || object.type === "path"
                    ? PenTool
                    : object.type === "group"
                      ? Layers3
                      : Shapes;
            return (
              <div className="object-tree-node" key={object.id}>
                <div
                  className={`object-row ${selectedObjects.includes(object.id) ? "is-selected" : ""} ${draggedObjectId === object.id ? "is-dragging" : ""}`}
                  {...outlinerFocusProps(`object:${object.id}`)}
                  style={
                    {
                      "--object-depth": depth + objectDepth,
                    } as React.CSSProperties
                  }
                  draggable={renamingObjectId !== object.id}
                  onDragStart={(event) => {
                    setDraggedObjectId(object.id);
                    event.dataTransfer.effectAllowed = "move";
                    event.dataTransfer.setData("text/plain", object.id);
                  }}
                  onDragEnd={() => setDraggedObjectId(undefined)}
                  onDragOver={(event) => {
                    if (!currentDraggedObjectId()) return;
                    event.preventDefault();
                    event.dataTransfer.dropEffect = "move";
                  }}
                  onDrop={(event) => dropObject(event, object, layer)}
                >
                  <button
                    type="button"
                    className="tree-toggle"
                    title={
                      isGroup
                        ? normalizedQuery
                          ? "Expanded to show filter matches"
                          : isCollapsed
                          ? "Expand group"
                          : "Collapse group"
                        : undefined
                    }
                    aria-label={isGroup ? normalizedQuery ? `${object.name}: expanded for filter results` : `${isCollapsed ? "Expand" : "Collapse"} ${object.name}` : undefined}
                    aria-expanded={isGroup ? !isCollapsed || Boolean(normalizedQuery) : undefined}
                    disabled={!isGroup || Boolean(normalizedQuery)}
                    onClick={(event) => { if (event?.defaultPrevented) return; return isGroup && !normalizedQuery && toggleCollapsed(object.id); }}
                  >
                    {isGroup &&
                      (isCollapsed && !normalizedQuery ? (
                        <ChevronRight size={12} />
                      ) : (
                        <ChevronDown size={12} />
                      ))}
                  </button>
                  {renamingObjectId === object.id ? (
                    <InlineObjectNameEditor
                      key={JSON.stringify([document.id, object.id])}
                      name={object.name}
                      onCommit={(name) => replaceObject({ ...object, name }, "Rename object")}
                      onClose={(restoreFocus) => {
                        renameFocusReturnRef.current = restoreFocus ? object.id : undefined;
                        setRenamingObjectId((current) => current === object.id ? undefined : current);
                      }}
                    />
                  ) : (
                    <button
                      type="button"
                      className="object-main"
                      aria-pressed={selectedObjects.includes(object.id)}
                      data-object-id={object.id}
                      title={`${object.name} · ${object.type} · F2 to rename`}
                      aria-keyshortcuts="ArrowUp ArrowDown ArrowLeft ArrowRight Home End F2"
                      onClick={(event) => { if (event?.defaultPrevented) return; return selectObject(event, object.id, layer); }}
                      onDoubleClick={(event) => { if (event?.defaultPrevented) return; return setRenamingObjectId(object.id); }}
                      onKeyDown={(event) => {
                        navigateOutliner(event);
                        if (event.defaultPrevented || event.nativeEvent.isComposing || event.key !== "F2" || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
                        event.preventDefault(); event.stopPropagation(); setRenamingObjectId(object.id);
                      }}
                    >
                      <span className={`object-type-icon ${object.type}`}>
                        <ObjectIcon size={13} />
                      </span>
                      <span className="object-copy">
                        <strong>{object.name}</strong>
                        <small>
                          {object.type}
                          {isGroup ? ` · ${object.childIds.length}` : ""}
                        </small>
                      </span>
                    </button>
                  )}
                  <div className="object-quick-actions">
                    <button
                      type="button"
                      title="Reveal on canvas"
                      onClick={(event) => { if (event?.defaultPrevented) return; return revealObject(object.id); }}
                    >
                      <LocateFixed size={12} />
                    </button>
                    <button
                      type="button"
                      title={object.visible ? "Hide object" : "Show object"}
                      onClick={(event) => { if (event?.defaultPrevented) return; return replaceObject(
                          { ...object, visible: !object.visible },
                          object.visible ? "Hide object" : "Show object",
                        ); }
                      }
                    >
                      {object.visible ? (
                        <Eye size={12} />
                      ) : (
                        <EyeOff size={12} />
                      )}
                    </button>
                    <button
                      type="button"
                      title={object.locked ? "Unlock object" : "Lock object"}
                      onClick={(event) => { if (event?.defaultPrevented) return; return replaceObject(
                          { ...object, locked: !object.locked },
                          object.locked ? "Unlock object" : "Lock object",
                        ); }
                      }
                    >
                      {object.locked ? (
                        <Lock size={11} />
                      ) : (
                        <Unlock size={11} />
                      )}
                    </button>
                    <button
                      type="button"
                      title="Move object up"
                      disabled={!moveUp}
                      onClick={(event) => { if (event?.defaultPrevented) return; return moveUp && void apply(`Move ${object.name}`, [moveUp]); }
                      }
                    >
                      <ArrowUp size={11} />
                    </button>
                    <button
                      type="button"
                      title="Move object down"
                      disabled={!moveDown}
                      onClick={(event) => { if (event?.defaultPrevented) return; return moveDown && void apply(`Move ${object.name}`, [moveDown]); }
                      }
                    >
                      <ArrowDown size={11} />
                    </button>
                    <button
                      type="button"
                      title="Duplicate object"
                      onClick={(event) => { if (event?.defaultPrevented) return; return duplicateObject(object); }}
                    >
                      <Copy size={11} />
                    </button>
                    <button
                      type="button"
                      title="Delete object"
                      onClick={(event) => { if (event?.defaultPrevented) return; return deleteObject(object); }}
                    >
                      <Trash2 size={11} />
                    </button>
                  </div>
                </div>
                {isGroup && (normalizedQuery || !isCollapsed) && (
                  <div className="object-children">
                    {object.childIds.map((childId) =>
                      renderObject(childId, objectDepth + 1, nextPath),
                    )}
                  </div>
                )}
              </div>
            );
          };
          return (
            <div className="scene-layer" key={id}>
              <div
                className={`layer-row ${selected === id ? "is-selected" : ""}`}
                {...outlinerFocusProps(`layer:${id}`)}
                style={{ "--layer-depth": depth } as React.CSSProperties}
                onDragOver={(event) => {
                  if (layer.type === "vector" && currentDraggedObjectId())
                    event.preventDefault();
                }}
                onDrop={(event) => {
                  const sourceId = currentDraggedObjectId();
                  if (layer.type !== "vector" || !sourceId) return;
                  event.preventDefault();
                  event.stopPropagation();
                  const source = document.objects[sourceId];
                  setDraggedObjectId(undefined);
                  if (source)
                    moveObject(source, layer.id, layer.objectIds.length);
                }}
              >
                <button
                  type="button"
                  className="tree-toggle layer-tree-toggle"
                  disabled={layer.type === "paint" || Boolean(normalizedQuery)}
                  title={
                    layer.type === "paint"
                      ? undefined
                      : normalizedQuery
                        ? "Expanded to show filter matches"
                        : collapsedIds.has(layer.id)
                        ? "Expand layer"
                        : "Collapse layer"
                  }
                  aria-label={
                    layer.type === "paint"
                      ? undefined
                      : normalizedQuery ? `${layer.name}: expanded for filter results` : `${collapsedIds.has(layer.id) ? "Expand" : "Collapse"} ${layer.name}`
                  }
                  aria-expanded={layer.type === "paint" ? undefined : !collapsedIds.has(layer.id) || Boolean(normalizedQuery)}
                  onClick={(event) => { if (event?.defaultPrevented) return; if (!normalizedQuery && layer.type !== "paint") toggleCollapsed(layer.id); }}
                >
                  {layer.type !== "paint" &&
                    (collapsedIds.has(layer.id) && !normalizedQuery ? (
                      <ChevronRight size={12} />
                    ) : (
                      <ChevronDown size={12} />
                    ))}
                </button>
                <button className="layer-main" data-layer-id={id} aria-keyshortcuts="ArrowUp ArrowDown ArrowLeft ArrowRight Home End" aria-pressed={selected === id} onKeyDown={navigateOutliner} onClick={(event) => { if (event?.defaultPrevented) return; outlinerSearch.current = { query: "", at: 0 }; setSelected(id); }}>
                  <span className={`layer-thumbnail ${layer.type}`}>
                    <Layers3 size={15} />
                  </span>
                  <span className="layer-copy">
                    <strong>{layer.name}</strong>
                    <small>
                      {layer.type}
                      {layer.type === "vector"
                        ? ` · ${layer.objectIds.length} ${layer.objectIds.length === 1 ? "object" : "objects"}`
                        : layer.type === "paint"
                          ? ` · ${layer.strokes.length} ${layer.strokes.length === 1 ? "stroke" : "strokes"}`
                          : ""}
                    </small>
                  </span>
                  <span className="layer-opacity">
                    {Math.round(layer.opacity * 100)}%
                  </span>
                </button>
                <div className="layer-quick-actions">
                  <button
                    title={layer.visible ? "Hide layer" : "Show layer"}
                    onClick={(event) => { if (event?.defaultPrevented) return; return replace(
                        { ...layer, visible: !layer.visible },
                        layer.visible ? "Hide layer" : "Show layer",
                      ); }
                    }
                  >
                    {layer.visible ? <Eye size={13} /> : <EyeOff size={13} />}
                  </button>
                  <button
                    title={layer.locked ? "Unlock layer" : "Lock layer"}
                    onClick={(event) => { if (event?.defaultPrevented) return; return replace(
                        { ...layer, locked: !layer.locked },
                        layer.locked ? "Unlock layer" : "Lock layer",
                      ); }
                    }
                  >
                    {layer.locked ? <Lock size={12} /> : <Unlock size={12} />}
                  </button>
                  <button
                    title="Delete layer"
                    disabled={
                      (!layer.parentId && document.layerIds.length <= 1) ||
                      (layer.type === "group" && layer.childIds.length > 0)
                    }
                    onClick={(event) => { if (event?.defaultPrevented) return; return remove(layer); }}
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              </div>
              {layer.type === "vector" &&
                (normalizedQuery || !collapsedIds.has(layer.id)) && (
                  <div className="layer-objects" aria-label={`${layer.name} objects`}>
                    {[...layer.objectIds]
                      .reverse()
                      .filter((objectId) => !childObjectIds.has(objectId))
                      .map((objectId) => renderObject(objectId, 1))}
                  </div>
                )}
            </div>
          );
        })}
      </div>
      {selectedLayer && (
        <div className="layer-inspector">
          <label className="field">
            <span>Name</span>
            <ConfirmedTextInput
              key={JSON.stringify([document.id, selectedLayer.id, "name"])}
              aria-label="Layer name"
              maxLength={200}
              value={selectedLayer.name}
              onCommit={(name) => replace({ ...selectedLayer, name }, "Rename layer")}
            />
          </label>
          <label className="field">
            <span>Opacity · {Math.round(selectedLayer.opacity * 100)}%</span>
            <input
              type="range"
              min="0"
              max="100"
              value={Math.round(selectedLayer.opacity * 100)}
              onChange={(event) => { if (event?.defaultPrevented) return; return replace(
                  {
                    ...selectedLayer,
                    opacity: Number(event.target.value) / 100,
                  },
                  "Change layer opacity",
                ); }
              }
            />
          </label>
          <label className="field">
            <span>Blend mode</span>
            <select
              value={selectedLayer.blendMode}
              onChange={(event) => { if (event?.defaultPrevented) return; return replace(
                  {
                    ...selectedLayer,
                    blendMode: event.target
                      .value as IllustrationLayer["blendMode"],
                  },
                  "Change blend mode",
                ); }
              }
            >
              <option value="normal">Normal</option>
              <option value="multiply">Multiply</option>
              <option value="screen">Screen</option>
              <option value="overlay">Overlay</option>
              <option value="darken">Darken</option>
              <option value="lighten">Lighten</option>
              <option value="color-dodge">Color dodge</option>
              <option value="color-burn">Color burn</option>
              <option value="soft-light">Soft light</option>
              <option value="hard-light">Hard light</option>
              <option value="difference">Difference</option>
              <option value="exclusion">Exclusion</option>
            </select>
          </label>
          <div className="layer-order-controls" role="group" aria-label="Layer stacking order">
            <small>Within the current group</small>
            <button type="button" aria-disabled={layerSiblingMoveIndex(document.layers, document.layerIds, selectedLayer.id, 1) === undefined} onClick={(event) => { if (event?.defaultPrevented) return; void moveSelectedLayerBy(1); }}><ArrowUp size={13} /> Move up</button>
            <button type="button" aria-disabled={layerSiblingMoveIndex(document.layers, document.layerIds, selectedLayer.id, -1) === undefined} onClick={(event) => { if (event?.defaultPrevented) return; void moveSelectedLayerBy(-1); }}><ArrowDown size={13} /> Move down</button>
          </div>
          <label className="field">
            <span>Parent group</span>
            <select
              value={selectedLayer.parentId ?? ""}
              onChange={(event) => { if (event?.defaultPrevented) return; return void apply("Move layer", [
                  {
                    kind: "illustration.layer.move",
                    layerId: selectedLayer.id,
                    parentId: event.target.value || undefined,
                    expectedRevision: selectedLayer.revision,
                  },
                ]); }
              }
            >
              <option value="">Artboard root</option>
              {Object.values(document.layers)
                .filter(
                  (layer) =>
                    layer.type === "group" && layer.id !== selectedLayer.id && !selectedLayerDescendants.has(layer.id),
                )
                .map((layer) => (
                  <option key={layer.id} value={layer.id}>
                    {layer.name}
                  </option>
                ))}
            </select>
          </label>
          <label className="field">
            <span>Clipping mask layer</span>
            <select
              value={selectedLayer.maskLayerId ?? ""}
              onChange={(event) => { if (event?.defaultPrevented) return; return replace(
                  {
                    ...selectedLayer,
                    maskLayerId: event.target.value || undefined,
                  },
                  "Set clipping mask",
                ); }
              }
            >
              <option value="">None</option>
              {Object.values(document.layers)
                .filter(
                  (layer) =>
                    layer.id !== selectedLayer.id && layer.type === "vector",
                )
                .map((layer) => (
                  <option key={layer.id} value={layer.id}>
                    {layer.name}
                  </option>
                ))}
            </select>
          </label>
          <button className="mask-author-button" onClick={(event) => { if (event?.defaultPrevented) return;
            const timestamp = nowIso(); const maskLayerId = createId("mask-layer"); const maskObjectId = createId("mask-object");
            const maskLayer: IllustrationLayer = { id: maskLayerId, revision: 0, name: generatedEntityName(selectedLayer.name, { suffix: " mask" }), createdAt: timestamp, updatedAt: timestamp, createdBy: HUMAN_ACTOR.id, visible: false, locked: false, opacity: 1, blendMode: "normal", type: "vector", objectIds: [] };
            const maskObject: IllustrationObject = { id: maskObjectId, revision: 0, name: "Mask bounds", createdAt: timestamp, updatedAt: timestamp, createdBy: HUMAN_ACTOR.id, layerId: maskLayerId, visible: true, locked: false, opacity: 1, blendMode: "normal", transform: structuredClone(IDENTITY_TRANSFORM), type: "shape", shape: "rectangle", width: document.artboard.width, height: document.artboard.height, fill: { kind: "solid", color: "#ffffff" }, stroke: { paint: { kind: "none" }, width: 0, opacity: 1, lineCap: "round", lineJoin: "round", dash: [] } };
            void apply("Create editable layer mask", [{ kind: "illustration.layer.add", layer: maskLayer }, { kind: "illustration.object.add", object: maskObject }, { kind: "illustration.layer.replace", layer: { ...selectedLayer, maskLayerId }, expectedRevision: selectedLayer.revision }]);
          }}>Create editable layer mask</button>
          <MapSetupDisclosure
            label="Layer filters"
            idPrefix="illustration-layer-filters"
            expanded={illustrationLayerFiltersExpanded}
            summary={(selectedLayer.filters?.length ?? 0) + " filter" + ((selectedLayer.filters?.length ?? 0) === 1 ? "" : "s")}
            onExpandedChange={(expanded) => {
              const state = useEditorStore.getState();
              state.setWorkspaceLayoutPreferences({ ...state.workspaceLayoutPreferences, paletteCyclesExpanded: state.workspaceLayoutPreferences.paletteCyclesExpanded ?? true, tilesetSetupExpanded: state.workspaceLayoutPreferences.tilesetSetupExpanded ?? true, illustrationGuidesExpanded: state.workspaceLayoutPreferences.illustrationGuidesExpanded ?? true, illustrationLayerFiltersExpanded: expanded });
            }}
          >
            <LayerFilterStack layer={selectedLayer} onReplace={replace} />
          </MapSetupDisclosure>
        </div>
      )}
    </>
  );
}

function objectBounds(object: IllustrationObject): {
  x: number;
  y: number;
  width: number;
  height: number;
} {
  const local = approximateLocalObjectBounds(object);
  const left = local.x * object.transform.scaleX;
  const right = (local.x + local.width) * object.transform.scaleX;
  const top = local.y * object.transform.scaleY;
  const bottom = (local.y + local.height) * object.transform.scaleY;
  return {
    x: object.transform.x + Math.min(left, right),
    y: object.transform.y + Math.min(top, bottom),
    width: Math.max(1, Math.abs(right - left)),
    height: Math.max(1, Math.abs(bottom - top)),
  };
}

function ArtboardInspector({ document }: { document: IllustrationDocument }) {
  const illustrationGuidesExpanded = useEditorStore((state) => state.workspaceLayoutPreferences.illustrationGuidesExpanded ?? true);
  const applyTransaction = useEditorStore((state) => state.apply);
  const apply = (label: string, operations: Parameters<typeof applyTransaction>[1]) =>
    applyTransaction(label, operations, document.id, document.revision);
  type Artboard = IllustrationDocument['artboard'];
  type Values = { width: string; height: string; dpi: string; background: Artboard['background'] };
  type Edit = { values: Values; original: Artboard; revision: number; commit: typeof apply };
  const valuesFor = (artboard: Artboard): Values => ({ width: String(artboard.width), height: String(artboard.height), dpi: String(artboard.dpi), background: artboard.background });
  const [edit, setEdit, editRef] = usePointerState<Edit | undefined>(undefined);
  const [pending, setPending, pendingRef] = usePointerState(false);
  const [error, setError] = useState<string>();
  const mounted = useRef(true);
  useLayoutEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  type ArtboardAction = 'reset' | 'apply';
  const artboardActionSourcesRef = useRef<Partial<Record<ArtboardAction, { source: HTMLButtonElement; lease: object }>>>({});
  const artboardActionLease = {};
  const bindArtboardAction = (key: ArtboardAction) => (source: HTMLButtonElement | null) => { if (source) artboardActionSourcesRef.current[key] = { source, lease: artboardActionLease }; else if (artboardActionSourcesRef.current[key]?.lease === artboardActionLease) artboardActionSourcesRef.current[key] = undefined; };
  const ownsArtboardAction = (key: ArtboardAction, source: HTMLButtonElement) => mounted.current && source.isConnected && artboardActionSourcesRef.current[key]?.source === source && artboardActionSourcesRef.current[key]?.lease === artboardActionLease;
  type InspectorField = 'width' | 'height' | 'dpi' | 'transparent' | 'background'
    | 'snap-artboard' | 'snap-objects' | 'snap-guides' | 'snap-grid' | 'snap-pixel'
    | `guide-${string}-orientation` | `guide-${string}-color`;
  const fieldSourcesRef = useRef<Partial<Record<InspectorField, { source: HTMLInputElement | HTMLSelectElement; lease: object }>>>({});
  const fieldLease = {};
  const bindField = (key: InspectorField) => (source: HTMLInputElement | HTMLSelectElement | null) => { if (source) fieldSourcesRef.current[key] = { source, lease: fieldLease }; else if (fieldSourcesRef.current[key]?.lease === fieldLease) fieldSourcesRef.current[key] = undefined; };
  const ownsField = (key: InspectorField, source: HTMLInputElement | HTMLSelectElement) => mounted.current && source.isConnected && fieldSourcesRef.current[key]?.source === source && fieldSourcesRef.current[key]?.lease === fieldLease;
  const draft = edit?.values ?? valuesFor(document.artboard);
  const parse = (values: Values, original: Artboard): Artboard | undefined => {
    const width = Number(values.width); const height = Number(values.height); const dpi = Number(values.dpi);
    if (!Number.isInteger(width) || width < 1 || width > 8192 || !Number.isInteger(height) || height < 1 || height > 8192 || !Number.isInteger(dpi) || dpi < 1 || dpi > 1200) return;
    return { ...original, width, height, dpi, background: values.background };
  };
  const candidate = parse(draft, edit?.original ?? document.artboard);
  const changed = Boolean(edit && candidate && JSON.stringify(candidate) !== JSON.stringify(edit.original));
  const updateDraft = (update: (values: Values) => Values) => {
    if (!mounted.current || pendingRef.current) return;
    setEdit((current) => ({ values: update(current?.values ?? valuesFor(document.artboard)), original: current?.original ?? document.artboard, revision: current?.revision ?? document.revision, commit: current?.commit ?? apply })); setError(undefined);
  };
  const reset = () => { if (!mounted.current || pendingRef.current) return; setEdit(undefined); setError(undefined); };
  const applyArtboard = async () => {
    const submitted = editRef.current;
    if (!mounted.current || pendingRef.current || !submitted) return;
    const artboard = parse(submitted.values, submitted.original);
    if (!artboard) { setError('Use whole dimensions from 1 to 8192 pixels and DPI from 1 to 1200.'); return; }
    if (JSON.stringify(artboard) === JSON.stringify(submitted.original)) { reset(); return; }
    setPending(true); setError(undefined);
    try {
      const confirmed = await submitted.commit('Resize artboard', [{ kind: 'illustration.artboard.replace', artboard, expectedRevision: submitted.revision }]);
      if (!mounted.current) return;
      if (confirmed) setEdit(undefined);
      else setError('The artboard was not applied. Your draft is retained; Reset uses the current artboard.');
    } catch {
      if (mounted.current) setError('The artboard could not be confirmed. Check the current artboard before trying again.');
    } finally { if (mounted.current) setPending(false); }
  };
  const guides = document.guides ?? [];
  const snapSettings = document.snapSettings ?? { artboard: true, objects: true, guides: true, grid: false, pixel: false, gridSize: 16, tolerance: 8 };
  const replaceGuides = (next: typeof guides, label: string) => apply(label, [{ kind: 'illustration.guides.replace', guides: next, expectedRevision: document.revision }]);
  const replaceSnapping = (patch: Partial<typeof snapSettings>) => apply('Change snapping', [{ kind: 'illustration.snap-settings.replace', settings: { ...snapSettings, ...patch }, expectedRevision: document.revision }]);
  type GuideAction = 'add-vertical' | 'add-horizontal' | `guide-${string}-lock` | `guide-${string}-delete`;
  const guideActionSourcesRef = useRef<Partial<Record<GuideAction, { source: HTMLButtonElement; lease: object }>>>({});
  const guideActionLease = {};
  const bindGuideAction = (key: GuideAction) => (source: HTMLButtonElement | null) => { if (source) guideActionSourcesRef.current[key] = { source, lease: guideActionLease }; else if (guideActionSourcesRef.current[key]?.lease === guideActionLease) guideActionSourcesRef.current[key] = undefined; };
  const ownsGuideAction = (key: GuideAction, source: HTMLButtonElement) => mounted.current && source.isConnected && guideActionSourcesRef.current[key]?.source === source && guideActionSourcesRef.current[key]?.lease === guideActionLease;
  return (
    <div className="layer-inspector artboard-inspector">
      <div className="section-heading"><span>Artboard</span><small>px · sRGB</small></div>
      <div className="two-fields">
        <label className="field"><span>Width</span><input aria-label="Artboard width" type="number" min="1" max="8192" value={draft.width} readOnly={pending} ref={bindField("width")} onChange={(event) => { if (event?.defaultPrevented) return; if (ownsField("width", event.currentTarget)) updateDraft((current) => ({ ...current, width: event.currentTarget.value })); }} /></label>
        <label className="field"><span>Height</span><input aria-label="Artboard height" type="number" min="1" max="8192" value={draft.height} readOnly={pending} ref={bindField("height")} onChange={(event) => { if (event?.defaultPrevented) return; if (ownsField("height", event.currentTarget)) updateDraft((current) => ({ ...current, height: event.currentTarget.value })); }} /></label>
      </div>
      <label className="field"><span>DPI</span><input aria-label="Artboard DPI" type="number" min="1" max="1200" value={draft.dpi} readOnly={pending} ref={bindField("dpi")} onChange={(event) => { if (event?.defaultPrevented) return; if (ownsField("dpi", event.currentTarget)) updateDraft((current) => ({ ...current, dpi: event.currentTarget.value })); }} /></label>
      <label className="checkbox-row"><input type="checkbox" checked={draft.background === null} disabled={pending} ref={bindField("transparent")} onChange={(event) => { if (event?.defaultPrevented) return; if (ownsField("transparent", event.currentTarget)) updateDraft((current) => ({ ...current, background: event.currentTarget.checked ? null : '#fffdf7' })); }} /><span>Transparent background</span></label>
      {draft.background !== null && <label className="field"><span>Background</span><input aria-label="Artboard background color" type="color" value={draft.background.slice(0, 7)} disabled={pending} ref={bindField("background")} onChange={(event) => { if (event?.defaultPrevented) return; if (ownsField("background", event.currentTarget)) updateDraft((current) => ({ ...current, background: current.background === null ? null : colorWithRgb(current.background, event.currentTarget.value) })); }} /></label>}
      <div className="text-draft-actions" aria-busy={pending}><button type="button" disabled={pending || !edit} ref={bindArtboardAction('reset')} onClick={(event) => { if (!event.defaultPrevented && ownsArtboardAction('reset', event.currentTarget)) reset(); }}>Reset artboard draft</button><button type="button" className="primary-button" disabled={pending || !candidate || !changed} ref={bindArtboardAction('apply')} onClick={(event) => { if (!event.defaultPrevented && ownsArtboardAction('apply', event.currentTarget)) void applyArtboard(); }}>Apply artboard</button></div>
      {error && <small role="alert">{error}</small>}
      <MapSetupDisclosure
        label="Guides and snapping"
        idPrefix="illustration-guides"
        expanded={illustrationGuidesExpanded}
        summary={guides.length + " guide" + (guides.length === 1 ? "" : "s") + " · " + snapSettings.tolerance + "px snap tolerance"}
        onExpandedChange={(expanded) => {
          const state = useEditorStore.getState();
          state.setWorkspaceLayoutPreferences({ ...state.workspaceLayoutPreferences, paletteCyclesExpanded: state.workspaceLayoutPreferences.paletteCyclesExpanded ?? true, tilesetSetupExpanded: state.workspaceLayoutPreferences.tilesetSetupExpanded ?? true, illustrationGuidesExpanded: expanded });
        }}
      >
      <div className="section-heading"><span>Persistent guides</span><small>{guides.length}</small></div>
      <div className="guide-add-actions"><button type="button" ref={bindGuideAction('add-vertical')} onClick={(event) => { if (!event.defaultPrevented && ownsGuideAction('add-vertical', event.currentTarget)) replaceGuides([...guides, { id: createId('guide'), orientation: 'vertical', position: document.artboard.width / 2, color: '#2fa7a0', locked: false }], 'Add vertical guide'); }}>+ Vertical</button><button type="button" ref={bindGuideAction('add-horizontal')} onClick={(event) => { if (!event.defaultPrevented && ownsGuideAction('add-horizontal', event.currentTarget)) replaceGuides([...guides, { id: createId('guide'), orientation: 'horizontal', position: document.artboard.height / 2, color: '#e65f7d', locked: false }], 'Add horizontal guide'); }}>+ Horizontal</button></div>
      <div className="guide-list">{guides.map((guide) => <div className="guide-row" key={guide.id}>
        <select value={guide.orientation} disabled={guide.locked} ref={bindField(`guide-${guide.id}-orientation`)} onChange={(event) => { if (event?.defaultPrevented) return; if (ownsField(`guide-${guide.id}-orientation`, event.currentTarget)) replaceGuides(guides.map((entry) => entry.id === guide.id ? { ...entry, orientation: event.currentTarget.value as typeof guide.orientation } : entry), 'Turn guide'); }}><option value="vertical">V</option><option value="horizontal">H</option></select>
        <span className="guide-position-field"><ConfirmedNumberInput key={JSON.stringify([document.id, guide.id, "position"])} aria-label={`${guide.orientation} guide position`} min={-1000000} max={1000000} step="any" value={guide.position} disabled={guide.locked} onCommit={(position) => replaceGuides(guides.map((entry) => entry.id === guide.id ? { ...entry, position } : entry), 'Move guide')} /></span>
        <input aria-label="Guide color" type="color" value={guide.color.slice(0, 7)} ref={bindField(`guide-${guide.id}-color`)} onChange={(event) => { if (event?.defaultPrevented) return; if (ownsField(`guide-${guide.id}-color`, event.currentTarget)) replaceGuides(guides.map((entry) => entry.id === guide.id ? { ...entry, color: colorWithRgb(entry.color, event.currentTarget.value) } : entry), 'Color guide'); }} />
        <button type="button" title={guide.locked ? 'Unlock guide' : 'Lock guide'} ref={bindGuideAction(`guide-${guide.id}-lock`)} onClick={(event) => { if (!event.defaultPrevented && ownsGuideAction(`guide-${guide.id}-lock`, event.currentTarget)) replaceGuides(guides.map((entry) => entry.id === guide.id ? { ...entry, locked: !entry.locked } : entry), guide.locked ? 'Unlock guide' : 'Lock guide'); }}>{guide.locked ? <Lock size={11} /> : <Unlock size={11} />}</button>
        <button type="button" title="Delete guide" ref={bindGuideAction(`guide-${guide.id}-delete`)} onClick={(event) => { if (!event.defaultPrevented && ownsGuideAction(`guide-${guide.id}-delete`, event.currentTarget)) replaceGuides(guides.filter((entry) => entry.id !== guide.id), 'Delete guide'); }}><Trash2 size={11} /></button>
      </div>)}</div>
      <div className="section-heading"><span>Snapping</span><small>{snapSettings.tolerance}px tolerance</small></div>
      <div className="snap-settings-grid">
        {([['artboard', 'Artboard'], ['objects', 'Objects'], ['guides', 'Guides'], ['grid', 'Grid'], ['pixel', 'Pixels']] as const).map(([key, label]) => <label className="checkbox-row" key={key}><input type="checkbox" checked={snapSettings[key]} ref={bindField(`snap-${key}`)} onChange={(event) => { if (event?.defaultPrevented) return; if (ownsField(`snap-${key}`, event.currentTarget)) replaceSnapping({ [key]: event.currentTarget.checked }); }} /><span>{label}</span></label>)}
      </div>
      <div className="two-fields"><label className="field"><span>Grid size</span><ConfirmedNumberInput key={`${document.id}:snap-grid-size`} aria-label="Snap grid size" min={1} max={4096} step="any" value={snapSettings.gridSize} onCommit={(gridSize) => replaceSnapping({ gridSize })} /></label><label className="field"><span>Tolerance</span><ConfirmedNumberInput key={`${document.id}:snap-tolerance`} aria-label="Snap tolerance" min={0} max={128} step="any" value={snapSettings.tolerance} onCommit={(tolerance) => replaceSnapping({ tolerance })} /></label></div>
      </MapSetupDisclosure>
    </div>
  );
}

type GradientFill = Extract<PaintStyle, { kind: "linear-gradient" | "radial-gradient" }>;

function GradientEditor({ fill, newColor, onApply }: { fill: GradientFill; newColor: string; onApply: (fill: GradientFill) => Promise<boolean> | boolean | undefined }) {
  type Edit = { value: GradientFill; original: GradientFill; commit: typeof onApply };
  const [edit, setEdit, editRef] = usePointerState<Edit | undefined>(undefined);
  const [pending, setPending, pendingRef] = usePointerState(false);
  const [draftVersion, setDraftVersion, draftVersionRef] = usePointerState(0);
  const [error, setError] = useState<string>();
  const mounted = useRef(true);
  useLayoutEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const draft = edit?.value ?? fill;
  const updateDraft = (update: (value: GradientFill) => GradientFill) => {
    if (!mounted.current || pendingRef.current) return;
    const current = editRef.current; const value = current?.value ?? fill; const next = update(value);
    if (next === value) return;
    setEdit({ value: next, original: current?.original ?? fill, commit: current?.commit ?? onApply }); setError(undefined);
  };
  const clear = () => { setEdit(undefined); setDraftVersion((version) => version + 1); };
  const reset = (event?: { defaultPrevented: boolean }) => { if (event?.defaultPrevented) return; if (!mounted.current || pendingRef.current) return; clear(); setError(undefined); };
  const beginDraft = () => { if (draftVersionRef.current === draftVersion && !editRef.current) updateDraft((current) => ({ ...current })); };
  const stageNumber = (update: (value: GradientFill) => GradientFill) => {
    if (!mounted.current || pendingRef.current || draftVersionRef.current !== draftVersion) return false;
    updateDraft(update); return true;
  };
  const updateStop = (index: number, patch: Partial<GradientFill["stops"][number]>) => {
    if (draftVersionRef.current !== draftVersion) return;
    updateDraft((current) => ({ ...current, stops: current.stops.map((stop, stopIndex) => stopIndex === index ? { ...stop, ...patch } : stop) }));
  };
  const addStop = (event?: { defaultPrevented: boolean }) => { if (event?.defaultPrevented) return; return updateDraft((current) => {
    if (current.stops.length >= 32) return current;
    setDraftVersion((version) => version + 1);
    const ordered = [...current.stops].sort((left, right) => left.offset - right.offset); let offset = 0.5; let gap = -1;
    for (let index = 1; index < ordered.length; index += 1) { const candidate = ordered[index].offset - ordered[index - 1].offset; if (candidate > gap) { gap = candidate; offset = (ordered[index].offset + ordered[index - 1].offset) / 2; } }
    return { ...current, stops: [...current.stops, { offset, color: newColor, opacity: 1 }].sort((left, right) => left.offset - right.offset) };
  }); };
  const applyGradient = async () => {
    const submitted = editRef.current;
    if (!mounted.current || pendingRef.current || !submitted) return;
    if (JSON.stringify(submitted.value) === JSON.stringify(submitted.original)) { reset(); return; }
    setPending(true); setError(undefined);
    try {
      const confirmed = await submitted.commit({ ...submitted.value, stops: [...submitted.value.stops].sort((left, right) => left.offset - right.offset) });
      if (!mounted.current) return;
      if (confirmed) clear();
      else setError('The gradient was not applied. Your draft is retained; Reset uses the current gradient.');
    } catch {
      if (mounted.current) setError('The gradient could not be confirmed. Check the current gradient before trying again.');
    } finally { if (mounted.current) setPending(false); }
  };
  const cssStops = [...draft.stops].sort((left, right) => left.offset - right.offset).map((stop) => `${colorWithOpacity(stop.color, stop.opacity)} ${stop.offset * 100}%`).join(", ");
  return (
    <div className="gradient-editor" aria-busy={pending}>
      <div className="gradient-preview" style={{ background: draft.kind === "radial-gradient" ? `radial-gradient(circle, ${cssStops})` : `linear-gradient(90deg, ${cssStops})` }} />
      <div className="gradient-coordinates">
        {(["x1", "y1", "x2", "y2"] as const).map((key) => <label key={key} onFocusCapture={beginDraft}><span>{key.toUpperCase()}</span><ConfirmedNumberInput key={`${draftVersion}:${key}`} aria-label={`Gradient ${key.toUpperCase()}`} disabled={pending} step="any" value={draft[key]} onCommit={(value) => stageNumber((current) => ({ ...current, [key]: value }))} /></label>)}
      </div>
      <div className="gradient-stop-list">
        {draft.stops.map((stop, index) => <div className="gradient-stop-row" key={index}>
          <input aria-label={`Gradient stop ${index + 1} color`} type="color" disabled={pending} value={stop.color.slice(0, 7)} onChange={(event) => { if (event?.defaultPrevented) return; return updateStop(index, { color: colorWithRgb(stop.color, event.target.value) }); }} />
          <label onFocusCapture={beginDraft}><span>Position</span><ConfirmedNumberInput key={`${draftVersion}:${index}:position`} aria-label={`Gradient stop ${index + 1} position percent`} disabled={pending} min={0} max={100} step="any" value={stop.offset * 100} onCommit={(value) => stageNumber((current) => ({ ...current, stops: current.stops.map((entry, position) => position === index ? { ...entry, offset: value / 100 } : entry) }))} /></label>
          <label onFocusCapture={beginDraft}><span>Opacity</span><ConfirmedNumberInput key={`${draftVersion}:${index}:opacity`} aria-label={`Gradient stop ${index + 1} opacity percent`} disabled={pending} min={0} max={100} step="any" value={(stop.opacity ?? 1) * 100} onCommit={(value) => stageNumber((current) => ({ ...current, stops: current.stops.map((entry, position) => position === index ? { ...entry, opacity: value / 100 } : entry) }))} /></label>
          <button title="Delete gradient stop" disabled={pending || draft.stops.length <= 2} onClick={(event) => { if (event?.defaultPrevented) return; if (draftVersionRef.current !== draftVersion) return; updateDraft((current) => { if (current.stops.length <= 2) return current; setDraftVersion((version) => version + 1); return { ...current, stops: current.stops.filter((_, stopIndex) => stopIndex !== index) }; }); }}><Trash2 size={12} /></button>
        </div>)}
      </div>
      <small>{draft.stops.length} / 32 stops</small>
      <div className="gradient-actions"><button type="button" disabled={pending || draft.stops.length >= 32} onClick={addStop}>Add stop</button><button type="button" disabled={pending || !edit} onClick={reset}>Reset gradient draft</button><button type="button" className="primary-button" disabled={pending || !edit} onClick={(event) => { if (event?.defaultPrevented) return; return void applyGradient(); }}>Apply gradient</button></div>
      {error && <small role="alert">{error}</small>}
    </div>
  );
}

function TextInspector({ object, onReplace }: { object: TextObject; onReplace: (object: TextObject, label: string) => Promise<boolean> | boolean | undefined }) {
  const illustrationTextStyleExpanded = useEditorStore((state) => state.workspaceLayoutPreferences.illustrationTextStyleExpanded ?? true);
  type Edit = { text: string; object: TextObject; commit: typeof onReplace };
  const [edit, setEdit, editRef] = usePointerState<Edit | undefined>(undefined);
  const [chosen, setChosen, chosenRef] = usePointerState({ text: object.text, start: 0, end: object.text.length });
  const [pending, setPending, pendingRef] = usePointerState(false);
  const [error, setError] = useState<string>();
  const mounted = useRef(true);
  type TextStyleFieldSource = HTMLInputElement | HTMLSelectElement;
  const textStyleFieldSourcesRef = useRef<Record<string, { source: TextStyleFieldSource; lease: object } | undefined>>({});
  const textStyleFieldLease = {};
  const bindTextStyleField = (key: string) => (source: TextStyleFieldSource | null) => { if (source) textStyleFieldSourcesRef.current[key] = { source, lease: textStyleFieldLease }; else if (textStyleFieldSourcesRef.current[key]?.lease === textStyleFieldLease) textStyleFieldSourcesRef.current[key] = undefined; };
  const ownsTextStyleField = (key: string, source: TextStyleFieldSource) => mounted.current && source.isConnected && !source.disabled && textStyleFieldSourcesRef.current[key]?.source === source && textStyleFieldSourcesRef.current[key]?.lease === textStyleFieldLease;
  const textAlignActionSourcesRef = useRef<Record<string, { source: HTMLButtonElement; lease: object } | undefined>>({});
  const textAlignActionLease = {};
  const bindTextAlignAction = (key: string) => (source: HTMLButtonElement | null) => { if (source) textAlignActionSourcesRef.current[key] = { source, lease: textAlignActionLease }; else if (textAlignActionSourcesRef.current[key]?.lease === textAlignActionLease) textAlignActionSourcesRef.current[key] = undefined; };
  const ownsTextAlignAction = (key: string, source: HTMLButtonElement) => mounted.current && source.isConnected && !source.disabled && textAlignActionSourcesRef.current[key]?.source === source && textAlignActionSourcesRef.current[key]?.lease === textAlignActionLease;
  const textContentSourceRef = useRef<{ source: HTMLTextAreaElement; lease: object } | undefined>(undefined);
  const textContentLease = {};
  const bindTextContent = (source: HTMLTextAreaElement | null) => { if (source) textContentSourceRef.current = { source, lease: textContentLease }; else if (textContentSourceRef.current?.lease === textContentLease) textContentSourceRef.current = undefined; };
  const ownsTextContent = (source: HTMLTextAreaElement) => mounted.current && source.isConnected && !source.disabled && textContentSourceRef.current?.source === source && textContentSourceRef.current?.lease === textContentLease;
  useLayoutEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const draftText = edit?.text ?? object.text;
  const selection = chosen.text === object.text ? chosen : { start: 0, end: 0 };
  const style = textStyleAt(object, selection.start);
  const styleBlocked = pending || Boolean(edit);
  const canStyle = () => mounted.current && !pendingRef.current && !editRef.current;
  const reset = (event?: { defaultPrevented: boolean }) => { if (event?.defaultPrevented) return; if (!mounted.current || pendingRef.current) return; setEdit(undefined); setError(undefined); };
  const changeText = (text: string) => {
    if (!mounted.current || pendingRef.current) return;
    setEdit((current) => ({ text, object: current?.object ?? object, commit: current?.commit ?? onReplace })); setError(undefined);
  };
  const transact = async (next: TextObject, label: string, commit = onReplace) => {
    if (!mounted.current || pendingRef.current) return false;
    setPending(true); setError(undefined);
    try {
      const confirmed = await commit(next, label);
      if (mounted.current && !confirmed) setError('The text change was not applied. An unfinished draft is retained; Reset uses the current text.');
      return Boolean(confirmed);
    } catch {
      if (mounted.current) setError('The text change could not be confirmed. Check the current text before trying again.');
      return false;
    } finally { if (mounted.current) setPending(false); }
  };
  const applyText = async () => {
    const submitted = editRef.current;
    if (!mounted.current || pendingRef.current || !submitted) return;
    if (submitted.text.length > MAX_ILLUSTRATION_TEXT_LENGTH) { setError(`Text is limited to ${MAX_ILLUSTRATION_TEXT_LENGTH.toLocaleString()} characters.`); return; }
    if (submitted.text === submitted.object.text) { reset(); return; }
    if (await transact(replaceStyledText(submitted.object, submitted.text), 'Edit text', submitted.commit)) {
      if (mounted.current) setEdit(undefined);
    }
  };
  const replace = (next: TextObject, label: string) => canStyle() && useEditorStore.getState().workspaceLayoutPreferences.illustrationTextStyleExpanded !== false ? transact(next, label) : Promise.resolve(false);
  const applyStyle = (patch: Parameters<typeof applyTextStyleRange>[3], label: string, range?: { start: number; end: number }) => {
    if (!canStyle()) return Promise.resolve(false);
    const current = range ?? (chosenRef.current.text === object.text ? chosenRef.current : { start: 0, end: 0 });
    return current.end > current.start ? replace(applyTextStyleRange(object, current.start, current.end, patch), label) : Promise.resolve(false);
  };
  return (
    <div className="typography-editor" aria-busy={pending}>
      <div className="section-heading"><span>Typography</span><small>{selection.end > selection.start ? `${selection.start}–${selection.end}` : "Select text to style"}</small></div>
      <label className="field"><span>Text</span><textarea maxLength={MAX_ILLUSTRATION_TEXT_LENGTH} value={draftText} readOnly={pending} ref={bindTextContent} onChange={(event) => { if (event?.defaultPrevented) return; if (ownsTextContent(event.currentTarget)) return changeText(event.currentTarget.value); }} onSelect={(event) => { if (event?.defaultPrevented) return; if (ownsTextContent(event.currentTarget) && canStyle()) setChosen({ text: object.text, start: event.currentTarget.selectionStart, end: event.currentTarget.selectionEnd }); }} /></label>
      <div className="text-draft-actions"><button type="button" disabled={pending || !edit} onClick={reset}>Reset text draft</button><button type="button" className="primary-button" disabled={pending || !edit} onClick={(event) => { if (event?.defaultPrevented) return; return void applyText(); }}>Apply text</button></div>
      {error && <small role="alert">{error}</small>}
      {edit && <small>Apply or reset the text draft before changing typography.</small>}
      <MapSetupDisclosure
        label="Text styling"
        idPrefix="illustration-text-style"
        expanded={illustrationTextStyleExpanded}
        summary={(selection.end > selection.start ? selection.start + "–" + selection.end + " selected" : "Select text to style") + " · " + object.align + " alignment · " + object.width + " × " + object.height + " text box"}
        onExpandedChange={(expanded) => {
          const state = useEditorStore.getState();
          state.setWorkspaceLayoutPreferences({ ...state.workspaceLayoutPreferences, paletteCyclesExpanded: state.workspaceLayoutPreferences.paletteCyclesExpanded ?? true, tilesetSetupExpanded: state.workspaceLayoutPreferences.tilesetSetupExpanded ?? true, illustrationGuidesExpanded: state.workspaceLayoutPreferences.illustrationGuidesExpanded ?? true, illustrationLayerFiltersExpanded: state.workspaceLayoutPreferences.illustrationLayerFiltersExpanded ?? true, illustrationObjectFiltersExpanded: state.workspaceLayoutPreferences.illustrationObjectFiltersExpanded ?? true, illustrationTextStyleExpanded: expanded });
        }}
      >
      <fieldset className="text-style-fields" disabled={styleBlocked}>
      <div className="two-fields">
        <label className="field"><span>Font</span><ConfirmedTextInput key={`${object.id}:font:${selection.start}:${selection.end}`} aria-label="Text font family" disabled={styleBlocked || selection.end <= selection.start} maxLength={200} value={style.fontFamily} onCommit={(fontFamily) => applyStyle({ fontFamily }, "Style text range", selection)} /></label>
        <label className="field"><span>Size</span><ConfirmedNumberInput key={`${object.id}:size:${selection.start}:${selection.end}`} aria-label="Text font size" disabled={styleBlocked || selection.end <= selection.start} min={1} max={500} step="any" value={style.fontSize} onCommit={(fontSize) => applyStyle({ fontSize }, "Style text range", selection)} /></label>
        <label className="field"><span>Weight</span><select value={style.fontWeight} ref={bindTextStyleField("weight")} onChange={(event) => { if (event?.defaultPrevented) return; if (ownsTextStyleField("weight", event.currentTarget)) return applyStyle({ fontWeight: Number(event.currentTarget.value) }, "Style text range"); }}><option value="300">Light</option><option value="400">Regular</option><option value="500">Medium</option><option value="600">Semibold</option><option value="700">Bold</option><option value="800">Extra bold</option></select></label>
        <label className="field"><span>Tracking</span><ConfirmedNumberInput key={`${object.id}:tracking:${selection.start}:${selection.end}`} aria-label="Text tracking" disabled={styleBlocked || selection.end <= selection.start} min={-20} max={100} step="any" value={style.letterSpacing} onCommit={(letterSpacing) => applyStyle({ letterSpacing }, "Style text range", selection)} /></label>
      </div>
      <div className="typography-style-row">
        <label><input type="checkbox" checked={style.fontStyle === "italic"} disabled={styleBlocked || selection.end <= selection.start} ref={bindTextStyleField("italic")} onChange={(event) => { if (event?.defaultPrevented) return; if (ownsTextStyleField("italic", event.currentTarget)) return applyStyle({ fontStyle: event.currentTarget.checked ? "italic" : "normal" }, "Style text range"); }} /> Italic</label>
        <label><input type="checkbox" checked={Boolean(style.underline)} disabled={styleBlocked || selection.end <= selection.start} ref={bindTextStyleField("underline")} onChange={(event) => { if (event?.defaultPrevented) return; if (ownsTextStyleField("underline", event.currentTarget)) return applyStyle({ underline: event.currentTarget.checked }, "Style text range"); }} /> Underline</label>
        <input aria-label="Text range color" type="color" value={style.color.slice(0, 7)} disabled={styleBlocked || selection.end <= selection.start} ref={bindTextStyleField("color")} onChange={(event) => { if (event?.defaultPrevented) return; if (ownsTextStyleField("color", event.currentTarget)) return applyStyle((current) => ({ color: colorWithRgb(current.color, event.currentTarget.value) }), "Style text range"); }} />
      </div>
      <div className="align-grid text-align-grid">{(["left", "center", "right", "justify"] as const).map((align) => <button type="button" className={object.align === align ? "is-active" : ""} key={align} ref={bindTextAlignAction(align)} onClick={(event) => { if (!event.defaultPrevented && ownsTextAlignAction(align, event.currentTarget)) return replace({ ...object, align }, "Align text"); }}>{align}</button>)}</div>
      <div className="transform-grid">
        <label><span>Box width</span><ConfirmedNumberInput key={`${object.id}:text-width`} aria-label="Text box width" disabled={styleBlocked} min={1} max={8192} step="any" value={object.width} onCommit={(width) => replace({ ...object, width }, "Resize text box")} /></label>
        <label><span>Box height</span><ConfirmedNumberInput key={`${object.id}:text-height`} aria-label="Text box height" disabled={styleBlocked} min={1} max={8192} step="any" value={object.height} onCommit={(height) => replace({ ...object, height }, "Resize text box")} /></label>
        <label><span>Line height</span><ConfirmedNumberInput key={`${object.id}:line-height`} aria-label="Text line height" disabled={styleBlocked} min={0.5} max={5} step={0.05} value={object.lineHeight} onCommit={(lineHeight) => replace({ ...object, lineHeight }, "Change line height")} /></label>
      </div>
      </fieldset>
      </MapSetupDisclosure>
      <small>Double-click visible unlocked text on the canvas, or select it and press Enter, to edit content in place. Range typography remains in this inspector. Text wraps to the box width; explicit line breaks, per-range style, alignment, tracking, and underline render identically in the editor and headless export.</small>
    </div>
  );
}

function ObjectFilterStack({ object, onReplace }: { object: IllustrationObject; onReplace: (object: IllustrationObject, label: string) => void }) {
  const mounted = useRef(true);
  useLayoutEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  type ObjectFilterFieldSource = HTMLInputElement | HTMLSelectElement;
  const objectFilterFieldSourcesRef = useRef<Record<string, { source: ObjectFilterFieldSource; lease: object } | undefined>>({});
  const objectFilterFieldLease = {};
  const bindObjectFilterField = (key: string) => (source: ObjectFilterFieldSource | null) => { if (source) objectFilterFieldSourcesRef.current[key] = { source, lease: objectFilterFieldLease }; else if (objectFilterFieldSourcesRef.current[key]?.lease === objectFilterFieldLease) objectFilterFieldSourcesRef.current[key] = undefined; };
  const ownsObjectFilterField = (key: string, source: ObjectFilterFieldSource) => mounted.current && source.isConnected && objectFilterFieldSourcesRef.current[key]?.source === source && objectFilterFieldSourcesRef.current[key]?.lease === objectFilterFieldLease;
  const objectFilterActionSourcesRef = useRef<Record<string, { source: HTMLButtonElement; lease: object } | undefined>>({});
  const objectFilterActionLease = {};
  const bindObjectFilterAction = (key: string) => (source: HTMLButtonElement | null) => { if (source) objectFilterActionSourcesRef.current[key] = { source, lease: objectFilterActionLease }; else if (objectFilterActionSourcesRef.current[key]?.lease === objectFilterActionLease) objectFilterActionSourcesRef.current[key] = undefined; };
  const ownsObjectFilterAction = (key: string, source: HTMLButtonElement) => mounted.current && source.isConnected && !source.disabled && objectFilterActionSourcesRef.current[key]?.source === source && objectFilterActionSourcesRef.current[key]?.lease === objectFilterActionLease;
  type Filters = NonNullable<IllustrationObject["filters"]>;
  type FilterType = Filters[number]["type"];
  const [newFilter, setNewFilter] = useState<FilterType>("brightness");
  const filters = object.filters ?? [];
  const replaceFilters = (next: Filters, label: string) => onReplace({ ...object, filters: next }, label);
  const range = (type: FilterType) => type === "hue" ? { min: -180, max: 180, step: 1 } : type === "blur" ? { min: 0, max: 40, step: 0.25 } : { min: -1, max: 1, step: 0.05 };
  const initial = (type: FilterType) => type === "hue" ? 15 : type === "blur" ? 2 : 0.15;
  return (
    <div className="filter-stack">
      <div className="section-heading"><span>{object.type === "image" ? "Image" : "Object"} filter stack</span><small>{filters.length}</small></div>
      {filters.length === 0 ? <small className="filter-empty">No adjustments. Filters remain editable and render in stack order.</small> : <div className="filter-stack-list">{filters.map((filter, index) => {
        const limits = range(filter.type); return <div className="filter-stack-row" key={`${filter.type}:${index}`}>
          <div className="filter-stack-title"><strong>{filter.type}</strong><output>{filter.type === "hue" ? `${Math.round(filter.value)}°` : filter.type === "blur" ? `${filter.value.toFixed(1)}px` : filter.value.toFixed(2)}</output></div>
          <input aria-label={`${filter.type} filter value`} type="range" min={limits.min} max={limits.max} step={limits.step} value={filter.value} ref={bindObjectFilterField(`object-filter-value:${filter.type}:${index}`)} onChange={(event) => { if (event?.defaultPrevented) return; if (ownsObjectFilterField(`object-filter-value:${filter.type}:${index}`, event.currentTarget)) replaceFilters(filters.map((entry, position) => position === index ? { ...entry, value: Number(event.currentTarget.value) } : entry), `Change ${filter.type} filter`); }} />
          <div className="filter-stack-actions"><button type="button" disabled={index === 0} title="Move filter earlier" ref={bindObjectFilterAction(`object-filter-earlier:${filter.type}:${index}`)} onClick={(event) => { if (event.defaultPrevented || !ownsObjectFilterAction(`object-filter-earlier:${filter.type}:${index}`, event.currentTarget)) return; const next = [...filters]; [next[index - 1], next[index]] = [next[index], next[index - 1]]; replaceFilters(next, "Reorder object filters"); }}><ArrowUp size={11} /></button><button type="button" disabled={index === filters.length - 1} title="Move filter later" ref={bindObjectFilterAction(`object-filter-later:${filter.type}:${index}`)} onClick={(event) => { if (event.defaultPrevented || !ownsObjectFilterAction(`object-filter-later:${filter.type}:${index}`, event.currentTarget)) return; const next = [...filters]; [next[index], next[index + 1]] = [next[index + 1], next[index]]; replaceFilters(next, "Reorder object filters"); }}><ArrowDown size={11} /></button><button type="button" title="Remove filter" ref={bindObjectFilterAction(`object-filter-remove:${filter.type}:${index}`)} onClick={(event) => { if (!event.defaultPrevented && ownsObjectFilterAction(`object-filter-remove:${filter.type}:${index}`, event.currentTarget)) replaceFilters(filters.filter((_, position) => position !== index), `Remove ${filter.type} filter`); }}><Trash2 size={11} /></button></div>
        </div>;
      })}</div>}
      <div className="filter-stack-add"><select aria-label="New object filter" value={newFilter} ref={bindObjectFilterField('new-object-filter')} onChange={(event) => { if (event?.defaultPrevented) return; if (ownsObjectFilterField('new-object-filter', event.currentTarget)) setNewFilter(event.currentTarget.value as FilterType); }}>{(["brightness", "contrast", "saturation", "hue", "blur"] as FilterType[]).map((type) => <option key={type} value={type}>{type}</option>)}</select><button type="button" ref={bindObjectFilterAction('add')} onClick={(event) => { if (!event.defaultPrevented && ownsObjectFilterAction('add', event.currentTarget)) replaceFilters([...filters, { type: newFilter, value: initial(newFilter) }], `Add ${newFilter} filter`); }}>+ Add</button>{filters.length > 0 && <button type="button" ref={bindObjectFilterAction('clear')} onClick={(event) => { if (!event.defaultPrevented && ownsObjectFilterAction('clear', event.currentTarget)) replaceFilters([], "Clear object filters"); }}>Clear</button>}</div>
    </div>
  );
}

function LayerFilterStack({ layer, onReplace }: { layer: IllustrationLayer; onReplace: (layer: IllustrationLayer, label: string) => void }) {
  const mounted = useRef(true);
  useLayoutEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  type FilterFieldSource = HTMLInputElement | HTMLSelectElement;
  const filterFieldSourcesRef = useRef<Record<string, { source: FilterFieldSource; lease: object } | undefined>>({});
  const filterFieldLease = {};
  const bindFilterField = (key: string) => (source: FilterFieldSource | null) => { if (source) filterFieldSourcesRef.current[key] = { source, lease: filterFieldLease }; else if (filterFieldSourcesRef.current[key]?.lease === filterFieldLease) filterFieldSourcesRef.current[key] = undefined; };
  const ownsFilterField = (key: string, source: FilterFieldSource) => mounted.current && source.isConnected && filterFieldSourcesRef.current[key]?.source === source && filterFieldSourcesRef.current[key]?.lease === filterFieldLease;
  const filterActionSourcesRef = useRef<Record<string, { source: HTMLButtonElement; lease: object } | undefined>>({});
  const filterActionLease = {};
  const bindFilterAction = (key: string) => (source: HTMLButtonElement | null) => { if (source) filterActionSourcesRef.current[key] = { source, lease: filterActionLease }; else if (filterActionSourcesRef.current[key]?.lease === filterActionLease) filterActionSourcesRef.current[key] = undefined; };
  const ownsFilterAction = (key: string, source: HTMLButtonElement) => mounted.current && source.isConnected && !source.disabled && filterActionSourcesRef.current[key]?.source === source && filterActionSourcesRef.current[key]?.lease === filterActionLease;
  type Filters = NonNullable<IllustrationLayer["filters"]>;
  type FilterType = Filters[number]["type"];
  const [newFilter, setNewFilter] = useState<FilterType>("brightness");
  const filters = layer.filters ?? [];
  const replaceFilters = (next: Filters, label: string) => onReplace({ ...layer, filters: next }, label);
  const range = (type: FilterType) => type === "hue" ? { min: -180, max: 180, step: 1 } : type === "blur" ? { min: 0, max: 40, step: 0.25 } : { min: -1, max: 1, step: 0.05 };
  const initial = (type: FilterType) => type === "hue" ? 15 : type === "blur" ? 2 : 0.15;
  return (
    <div className="filter-stack layer-filter-stack">
      <div className="section-heading"><span>Isolated layer filter stack</span><small>{filters.length}</small></div>
      {filters.length === 0 ? <small className="filter-empty">Filters apply after this layer or group is composited, preserving overlap behavior.</small> : <div className="filter-stack-list">{filters.map((filter, index) => {
        const limits = range(filter.type); return <div className="filter-stack-row" key={`${filter.type}:${index}`}>
          <div className="filter-stack-title"><strong>{filter.type}</strong><output>{filter.type === "hue" ? `${Math.round(filter.value)}°` : filter.type === "blur" ? `${filter.value.toFixed(1)}px` : filter.value.toFixed(2)}</output></div>
          <input aria-label={`${filter.type} layer filter value`} type="range" min={limits.min} max={limits.max} step={limits.step} value={filter.value} ref={bindFilterField(`filter-value:${filter.type}:${index}`)} onChange={(event) => { if (event?.defaultPrevented) return; if (ownsFilterField(`filter-value:${filter.type}:${index}`, event.currentTarget)) replaceFilters(filters.map((entry, position) => position === index ? { ...entry, value: Number(event.currentTarget.value) } : entry), `Change ${filter.type} layer filter` ); }} />
          <div className="filter-stack-actions"><button type="button" disabled={index === 0} title="Move filter earlier" ref={bindFilterAction(`filter-earlier:${filter.type}:${index}`)} onClick={(event) => { if (event.defaultPrevented || !ownsFilterAction(`filter-earlier:${filter.type}:${index}`, event.currentTarget)) return; const next = [...filters]; [next[index - 1], next[index]] = [next[index], next[index - 1]]; replaceFilters(next, "Reorder layer filters"); }}><ArrowUp size={11} /></button><button type="button" disabled={index === filters.length - 1} title="Move filter later" ref={bindFilterAction(`filter-later:${filter.type}:${index}`)} onClick={(event) => { if (event.defaultPrevented || !ownsFilterAction(`filter-later:${filter.type}:${index}`, event.currentTarget)) return; const next = [...filters]; [next[index], next[index + 1]] = [next[index + 1], next[index]]; replaceFilters(next, "Reorder layer filters"); }}><ArrowDown size={11} /></button><button type="button" title="Remove filter" ref={bindFilterAction(`filter-remove:${filter.type}:${index}`)} onClick={(event) => { if (!event.defaultPrevented && ownsFilterAction(`filter-remove:${filter.type}:${index}`, event.currentTarget)) replaceFilters(filters.filter((_, position) => position !== index), `Remove ${filter.type} layer filter`); }}><Trash2 size={11} /></button></div>
        </div>;
      })}</div>}
      <div className="filter-stack-add"><select aria-label="New layer filter" value={newFilter} ref={bindFilterField('new-filter')} onChange={(event) => { if (event?.defaultPrevented) return; if (ownsFilterField('new-filter', event.currentTarget)) setNewFilter(event.currentTarget.value as FilterType); }}>{(["brightness", "contrast", "saturation", "hue", "blur"] as FilterType[]).map((type) => <option key={type} value={type}>{type}</option>)}</select><button type="button" ref={bindFilterAction('add')} onClick={(event) => { if (!event.defaultPrevented && ownsFilterAction('add', event.currentTarget)) replaceFilters([...filters, { type: newFilter, value: initial(newFilter) }], `Add ${newFilter} layer filter`); }}>+ Add</button>{filters.length > 0 && <button type="button" ref={bindFilterAction('clear')} onClick={(event) => { if (!event.defaultPrevented && ownsFilterAction('clear', event.currentTarget)) replaceFilters([], "Clear layer filters"); }}>Clear</button>}</div>
    </div>
  );
}

function ObjectInspector({ document }: { document: IllustrationDocument }) {
  const illustrationShadowExpanded = useEditorStore((state) => state.workspaceLayoutPreferences.illustrationShadowExpanded ?? true);
  const illustrationObjectFiltersExpanded = useEditorStore((state) => state.workspaceLayoutPreferences.illustrationObjectFiltersExpanded ?? true);
  const selectedIds = useEditorStore((state) => state.selectedEntityIds);
  const setSelected = useEditorStore((state) => state.setSelectedEntities);
  const applySelection = useIllustrationSelectionEdit(document, selectedIds);
  const applyTransaction = useEditorStore((state) => state.apply);
  const apply = (label: string, operations: Parameters<typeof applyTransaction>[1]) =>
    applyTransaction(label, operations, document.id, document.revision);
  const notify = useEditorStore((state) => state.notify);
  const primaryColor = useEditorStore((state) => state.primaryColor);
  const secondaryColor = useEditorStore((state) => state.secondaryColor);
  const objects = selectedIds.map((id) => document.objects[id]).filter(Boolean);
  const object = objects.at(-1);
  const [alignmentTarget, setAlignmentTarget] = useState<AlignmentTarget>("selection");
  const [distributionMode, setDistributionMode] = useState<DistributionMode>("centers");
  const [pathSplitNode, setPathSplitNode] = useState(1);
  const objectFieldMounted = useRef(true);
  useLayoutEffect(() => { objectFieldMounted.current = true; return () => { objectFieldMounted.current = false; }; }, []);
  type ObjectInspectorFieldSource = HTMLInputElement | HTMLSelectElement;
  const objectFieldSourcesRef = useRef<Record<string, { source: ObjectInspectorFieldSource; lease: object } | undefined>>({});
  const objectFieldLease = {};
  const bindObjectField = (key: string) => (source: ObjectInspectorFieldSource | null) => { if (source) objectFieldSourcesRef.current[key] = { source, lease: objectFieldLease }; else if (objectFieldSourcesRef.current[key]?.lease === objectFieldLease) objectFieldSourcesRef.current[key] = undefined; };
  const ownsObjectField = (key: string, source: ObjectInspectorFieldSource) => {
    if (!objectFieldMounted.current || !source.isConnected || source.disabled || objectFieldSourcesRef.current[key]?.source !== source || objectFieldSourcesRef.current[key]?.lease !== objectFieldLease) return false;
    const state = useEditorStore.getState(), active = state.snapshot?.activeDocument;
    return active?.kind === 'illustration' && active.id === document.id && state.selectedEntityIds.filter((id) => Boolean(active.objects[id])).at(-1) === object?.id;
  };
  if (!object) return null;
  const replace = (next: IllustrationObject, label: string) => {
    const state = useEditorStore.getState(), active = state.snapshot?.activeDocument;
    if (
      active?.kind !== "illustration" || active.id !== document.id ||
      state.selectedEntityIds.filter((id) => Boolean(active.objects[id])).at(-1) !== object.id ||
      next.id !== object.id
    ) return Promise.resolve(false);
    return apply(label, [
      {
        kind: "illustration.object.replace",
        object: next,
        expectedRevision: document.objects[next.id].revision,
      },
    ]);
  };
  const replaceShadow = (next: IllustrationObject, label: string) => useEditorStore.getState().workspaceLayoutPreferences.illustrationShadowExpanded !== false ? replace(next, label) : Promise.resolve(false);
  const align = (
    mode: "left" | "center-x" | "right" | "top" | "center-y" | "bottom",
  ) => {
    const aligned = alignIllustrationObjects(objects, mode, alignmentTarget, { x: 0, y: 0, width: document.artboard.width, height: document.artboard.height }, object.id);
    const operations = aligned.map((entry) => ({
        kind: "illustration.object.replace" as const,
        object: entry,
        expectedRevision: entry.revision,
      }));
    void applySelection(`Align ${mode}`, operations, () => undefined);
  };
  const distribute = (axis: "x" | "y") => {
    if (objects.length < 3) {
      notify("Select at least three objects to distribute them.", "warning");
      return;
    }
    const distributed = distributeIllustrationObjects(objects, axis, distributionMode);
    const operations = distributed.map((entry) => ({
        kind: "illustration.object.replace" as const,
        object: entry,
        expectedRevision: entry.revision,
      }));
    void applySelection(`${distributionMode === "spacing" ? "Space" : "Distribute"} ${axis}`, operations, () => undefined);
  };
  const boolean = async (
    mode: "union" | "subtract" | "intersect" | "exclude",
  ) => {
    if (objects.length !== 2) {
      notify(
        "Select exactly two compatible vector shapes for a boolean operation.",
        "warning",
      );
      return;
    }
    try {
      const { createEditableBooleanPath } = await import("../common/path-boolean");
      const result = createEditableBooleanPath(objects[0], objects[1], mode);
      const operations: CanvasOperation[] = objects.map((entry) => ({
        kind: "illustration.object.delete",
        objectId: entry.id,
        expectedRevision: entry.revision,
      }));
      operations.push({ kind: "illustration.object.add", object: result });
      await applySelection(`${mode} paths`, operations, () => setSelected([result.id]));
    } catch (error) {
      notify(error instanceof Error ? error.message : String(error), "error");
    }
  };
  const applyPolishedGold = async () => {
    if (objects.length !== 1) {
      notify(
        "Select exactly one vector shape or path for a material preset.",
        "warning",
      );
      return;
    }
    try {
      const material = buildPolishedGoldMaterial(document, object);
      await applySelection("Apply Polished Gold material", material.operations, () => {
        setSelected(material.selectedObjectIds);
        notify(
          "Polished Gold created as an editable reflection stack.",
          "success",
        );
      });
    } catch (error) {
      notify(error instanceof Error ? error.message : String(error), "error");
    }
  };
  const parentGroup = Object.values(document.objects).find(
    (entry) => entry.type === "group" && entry.childIds.includes(object.id),
  );
  const containsObject = (
    groupId: string,
    candidateId: string,
    visited = new Set<string>(),
  ): boolean => {
    if (visited.has(groupId)) return false;
    visited.add(groupId);
    const group = document.objects[groupId];
    if (!group || group.type !== "group") return false;
    if (group.childIds.includes(candidateId)) return true;
    return group.childIds.some((childId) =>
      containsObject(childId, candidateId, visited),
    );
  };
  const compatibleGroups = Object.values(document.objects).filter(
    (entry) =>
      entry.type === "group" &&
      entry.id !== object.id &&
      entry.layerId === object.layerId &&
      (object.type !== "group" || !containsObject(object.id, entry.id)),
  );
  const maskCandidates = Object.values(document.objects).filter((entry) => entry.id !== object.id && entry.layerId === object.layerId && (entry.type === "shape" || entry.type === "path" || entry.type === "vector-stroke"));
  const selectionMask = objects.length > 1 && (object.type === "shape" || object.type === "path" || object.type === "vector-stroke") && objects.slice(0, -1).every((entry) => entry.layerId === object.layerId) ? object : undefined;
  const groupSelected = () => {
    if (objects.length === 0) return;
    const layerId = objects[0].layerId;
    if (objects.some((entry) => entry.layerId !== layerId)) {
      notify("Objects must share a vector layer before grouping.", "warning");
      return;
    }
    const layer = document.layers[layerId];
    if (!layer || layer.type !== "vector") return;
    const timestamp = nowIso();
    const group: IllustrationObject = {
      id: createId("object-group"),
      revision: 0,
      name: "Group",
      createdAt: timestamp,
      updatedAt: timestamp,
      createdBy: HUMAN_ACTOR.id,
      layerId,
      visible: true,
      locked: false,
      opacity: 1,
      blendMode: "normal",
      transform: structuredClone(IDENTITY_TRANSFORM),
      type: "group",
      childIds: objects.map((entry) => entry.id),
    };
    const operations: CanvasOperation[] = [
      {
        kind: "illustration.object.add",
        object: group,
        index:
          Math.max(...objects.map((entry) => layer.objectIds.indexOf(entry.id))) +
          1,
      },
      ...objects.map((entry) => ({
        kind: "illustration.object.move" as const,
        objectId: entry.id,
        layerId,
        index: layer.objectIds.indexOf(entry.id),
        parentGroupId: group.id,
        expectedRevision: entry.revision,
      })),
    ];
    void applySelection("Group objects", operations, () => setSelected([group.id]));
  };
  const pathObjects = objects.filter(
    (entry): entry is Extract<IllustrationObject, { type: "path" }> =>
      entry.type === "path",
  );
  let pathNodeCount = 0;
  if (object.type === "path") {
    try {
      pathNodeCount = inspectPathNodes(object.pathData).length;
    } catch {
      pathNodeCount = 0;
    }
  }
  const pathSplitMinimum = object.type === "path" && object.closed ? 0 : 1;
  const pathSplitMaximum =
    object.type === "path"
      ? object.closed
        ? pathNodeCount - 1
        : pathNodeCount - 2
      : -1;
  const selectedSplitNode = Math.max(
    pathSplitMinimum,
    Math.min(pathSplitNode, pathSplitMaximum),
  );
  const splitSelectedPath = async () => {
    if (object.type !== "path" || pathSplitMaximum < pathSplitMinimum) return;
    try {
      const split = splitPathAtNode(object.pathData, selectedSplitNode);
      const operations: CanvasOperation[] = [
        {
          kind: "illustration.object.replace",
          object: {
            ...object,
            pathData: split.primaryPathData,
            closed: false,
          },
          expectedRevision: object.revision,
        },
      ];
      let secondaryId: string | undefined;
      if (split.secondaryPathData) {
        const layer = document.layers[object.layerId];
        if (!layer || layer.type !== "vector")
          throw new Error("The path vector layer does not exist.");
        const timestamp = nowIso();
        secondaryId = createId("path");
        operations.push({
          kind: "illustration.object.add",
          object: {
            ...structuredClone(object),
            id: secondaryId,
            revision: 0,
            name: generatedEntityName(object.name, { suffix: " part 2" }),
            createdAt: timestamp,
            updatedAt: timestamp,
            createdBy: HUMAN_ACTOR.id,
            pathData: split.secondaryPathData,
            closed: false,
          },
          index: Math.max(0, layer.objectIds.indexOf(object.id) + 1),
          parentGroupId: parentGroup?.id,
          groupIndex:
            parentGroup?.type === "group"
              ? Math.max(0, parentGroup.childIds.indexOf(object.id) + 1)
              : undefined,
        });
      }
      await applySelection(object.closed ? "Cut closed path" : "Split path", operations,
        () => setSelected(secondaryId ? [object.id, secondaryId] : [object.id]));
    } catch (error) {
      notify(error instanceof Error ? error.message : String(error), "error");
    }
  };
  const joinSelectedPaths = async () => {
    if (pathObjects.length !== 2) {
      notify("Select exactly two open paths to join.", "warning");
      return;
    }
    const primary = pathObjects.at(-1)!;
    const secondary = pathObjects[0];
    try {
      const joined = joinPathObjects(primary, secondary, "nearest");
      await applySelection("Join paths", [
        {
          kind: "illustration.object.replace",
          object: joined,
          expectedRevision: primary.revision,
        },
        {
          kind: "illustration.object.delete",
          objectId: secondary.id,
          expectedRevision: secondary.revision,
        },
      ], () => setSelected([primary.id]));
    } catch (error) {
      notify(error instanceof Error ? error.message : String(error), "error");
    }
  };
  const supportsPaint = object.type === "shape" || object.type === "path";
  const editableOnCanvas = objects.every(createIllustrationSelectionEligibility(document));
  const editOnCanvas = (tool: "select" | "node") => {
    const state = useEditorStore.getState(), active = state.snapshot?.activeDocument;
    if (!objectFieldMounted.current || active?.kind !== "illustration" || active.id !== document.id || active.revision !== document.revision
      || state.selectedEntityIds !== selectedIds || !objects.every(createIllustrationSelectionEligibility(active))
      || tool === "node" && (objects.length !== 1 || object.type !== "path" || pathNodeCount === 0)) return;
    state.setTool(tool); state.revealEntity(object.id);
    window.document.getElementById("aidraw-canvas")?.focus({ preventScroll: true });
  };
  return (
    <div className="object-inspector">
      <div className="paint-actions">
        <button type="button" disabled={!editableOnCanvas} onClick={(event) => { if (!event.defaultPrevented && event.currentTarget.isConnected) editOnCanvas("select"); }}>Move / resize on canvas</button>
        {object.type === "path" && <button type="button" disabled={!editableOnCanvas || objects.length !== 1 || pathNodeCount === 0}
          title={pathNodeCount ? "Show square anchors and round curve handles" : "Convert arcs to editable curves below first"}
          onClick={(event) => { if (!event.defaultPrevented && event.currentTarget.isConnected) editOnCanvas("node"); }}>Edit anchors &amp; handles</button>}
      </div>
      <div className="section-heading">
        <span>
          {objects.length > 1
            ? `${objects.length} objects selected`
            : object.type}
        </span>
        <button onClick={(event) => { if (event?.defaultPrevented) return; return groupSelected(); }} title="Group selected objects">
          <Layers3 size={12} /> Group
        </button>
        <button
          onClick={(event) => { if (event?.defaultPrevented) return;
            void applySelection(
              "Delete objects",
              objects.map((entry) => ({
                kind: "illustration.object.delete",
                objectId: entry.id,
                expectedRevision: entry.revision,
              })),
              () => setSelected([]),
            );
          }}
        >
          <Trash2 size={12} /> Delete
        </button>
      </div>
      <label className="field">
        <span>Name</span>
        <input
          key={JSON.stringify([document.id, object.id, object.name])}
          defaultValue={object.name}
          ref={bindObjectField('name')}
          onBlur={(event) => { if (event?.defaultPrevented) return;
            if (!ownsObjectField('name', event.currentTarget)) return;
            const name = event.currentTarget.value.trim();
            if (name && name !== object.name)
              replace({ ...object, name }, "Rename object");
          }}
        />
      </label>
      <div className="object-location-grid">
        <label className="field">
          <span>Vector layer</span>
          <select
            value={object.layerId}
            ref={bindObjectField('layer')}
            onChange={(event) => { if (event?.defaultPrevented) return;
              if (!ownsObjectField('layer', event.currentTarget)) return;
              const targetLayer = document.layers[event.currentTarget.value];
              if (targetLayer?.type !== "vector") return;
              void apply("Move object to layer", [
                {
                  kind: "illustration.object.move",
                  objectId: object.id,
                  layerId: targetLayer.id,
                  index: targetLayer.objectIds.length,
                  expectedRevision: object.revision,
                },
              ]);
            }}
          >
            {Object.values(document.layers)
              .filter((layer) => layer.type === "vector")
              .map((layer) => (
                <option
                  key={layer.id}
                  value={layer.id}
                  disabled={
                    object.type === "group" &&
                    object.childIds.length > 0 &&
                    layer.id !== object.layerId
                  }
                >
                  {layer.name}
                </option>
              ))}
          </select>
        </label>
        <label className="field">
          <span>Object group</span>
          <select
            value={parentGroup?.id ?? ""}
            ref={bindObjectField('group')}
            onChange={(event) => { if (event?.defaultPrevented) return;
              if (!ownsObjectField('group', event.currentTarget)) return;
              const layer = document.layers[object.layerId];
              if (layer?.type !== "vector") return;
              void apply(event.currentTarget.value ? "Nest object" : "Ungroup object", [
                {
                  kind: "illustration.object.move",
                  objectId: object.id,
                  layerId: object.layerId,
                  index: layer.objectIds.indexOf(object.id),
                  parentGroupId: event.currentTarget.value || undefined,
                  expectedRevision: object.revision,
                },
              ]);
            }}
          >
            <option value="">No object group</option>
            {compatibleGroups.map((group) => (
              <option key={group.id} value={group.id}>
                {group.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="transform-grid">
        <label>
          <span>X</span>
          <InspectorNumberInput
            key={JSON.stringify([document.id, object.id, "x"])}
            aria-label="Object X"
            value={object.transform.x}
            onCommit={(value) =>
              replace(
                {
                  ...object,
                  transform: {
                    ...object.transform,
                    x: value,
                  },
                },
                "Move object",
              )
            }
          />
        </label>
        <label>
          <span>Y</span>
          <InspectorNumberInput
            key={JSON.stringify([document.id, object.id, "y"])}
            aria-label="Object Y"
            value={object.transform.y}
            onCommit={(value) =>
              replace(
                {
                  ...object,
                  transform: {
                    ...object.transform,
                    y: value,
                  },
                },
                "Move object",
              )
            }
          />
        </label>
        <label>
          <span>Rotate</span>
          <InspectorNumberInput
            key={JSON.stringify([document.id, object.id, "rotation"])}
            aria-label="Object rotation"
            value={object.transform.rotation}
            onCommit={(value) =>
              replace(
                {
                  ...object,
                  transform: {
                    ...object.transform,
                    rotation: value,
                  },
                },
                "Rotate object",
              )
            }
          />
        </label>
        <label>
          <span>Opacity</span>
          <InspectorNumberInput
            key={JSON.stringify([document.id, object.id, "opacity"])}
            aria-label="Object opacity percent"
            min={0}
            max={100}
            value={Number((object.opacity * 100).toPrecision(15))}
            onCommit={(value) =>
              replace(
                {
                  ...object,
                  opacity: value / 100,
                },
                "Change object opacity",
              )
            }
          />
        </label>
      </div>
      <div className="alignment-options"><label className="field"><span>Align to</span><select value={alignmentTarget} ref={bindObjectField('alignment-target')} onChange={(event) => { if (event?.defaultPrevented) return; if (!ownsObjectField('alignment-target', event.currentTarget)) return; setAlignmentTarget(event.currentTarget.value as AlignmentTarget); }}><option value="selection">Selection bounds</option><option value="key-object">Key object · {object.name}</option><option value="artboard">Artboard</option></select></label><label className="field"><span>Distribute by</span><select value={distributionMode} ref={bindObjectField('distribution-mode')} onChange={(event) => { if (event?.defaultPrevented) return; if (!ownsObjectField('distribution-mode', event.currentTarget)) return; setDistributionMode(event.currentTarget.value as DistributionMode); }}><option value="centers">Centers</option><option value="spacing">Equal gaps</option></select></label></div>
      <div className="align-grid">
        <button onClick={(event) => { if (event?.defaultPrevented) return; return align("left"); }}>Left</button>
        <button onClick={(event) => { if (event?.defaultPrevented) return; return align("center-x"); }}>Center X</button>
        <button onClick={(event) => { if (event?.defaultPrevented) return; return align("right"); }}>Right</button>
        <button onClick={(event) => { if (event?.defaultPrevented) return; return align("top"); }}>Top</button>
        <button onClick={(event) => { if (event?.defaultPrevented) return; return align("center-y"); }}>Center Y</button>
        <button onClick={(event) => { if (event?.defaultPrevented) return; return align("bottom"); }}>Bottom</button>
        <button onClick={(event) => { if (event?.defaultPrevented) return; return distribute("x"); }}>{distributionMode === "spacing" ? "Space X" : "Distribute X"}</button>
        <button onClick={(event) => { if (event?.defaultPrevented) return; return distribute("y"); }}>{distributionMode === "spacing" ? "Space Y" : "Distribute Y"}</button>
      </div>
      {supportsPaint && (
        <>
          <div className="section-heading">
            <span>Fill & path</span>
          </div>
          <div className="paint-actions">
            <button
              onClick={(event) => { if (event?.defaultPrevented) return; return replace(
                  { ...object, fill: { kind: "solid", color: primaryColor } },
                  "Set solid fill",
                ); }
              }
            >
              Solid
            </button>
            <button
              onClick={(event) => { if (event?.defaultPrevented) return; return replace(
                  {
                    ...object,
                    fill: {
                      kind: "linear-gradient",
                      x1: 0,
                      y1: 0,
                      x2: objectBounds(object).width,
                      y2: objectBounds(object).height,
                      stops: [
                        { offset: 0, color: primaryColor },
                        { offset: 1, color: secondaryColor },
                      ],
                    },
                  },
                  "Set linear gradient",
                ); }
              }
            >
              Linear gradient
            </button>
            <button
              onClick={(event) => { if (event?.defaultPrevented) return; return replace(
                  {
                    ...object,
                    fill: {
                      kind: "radial-gradient",
                      x1: objectBounds(object).width / 2,
                      y1: objectBounds(object).height / 2,
                      x2: objectBounds(object).width,
                      y2: objectBounds(object).height / 2,
                      stops: [
                        { offset: 0, color: primaryColor },
                        { offset: 1, color: secondaryColor },
                      ],
                    },
                  },
                  "Set radial gradient",
                ); }
              }
            >
              Radial
            </button>
          </div>
          {(object.fill.kind === "linear-gradient" || object.fill.kind === "radial-gradient") && <GradientEditor key={JSON.stringify([document.id, object.id, "gradient"])} fill={object.fill} newColor={primaryColor} onApply={(fill) => replace({ ...object, fill }, "Edit gradient stops")} />}
          {object.type === "path" && (
            <div className="path-node-actions">
              <button
                onClick={(event) => { if (event?.defaultPrevented) return; return replace(
                    {
                      ...object,
                      closed: !object.closed,
                      pathData: setPathClosed(object.pathData, !object.closed),
                    },
                    object.closed ? "Open path" : "Close path",
                  ); }
                }
              >
                {object.closed ? "Open path" : "Close path"}
              </button>
              {/[aA]/.test(object.pathData) && <button onClick={(event) => { if (event?.defaultPrevented) return; const converted = convertPathArcsToCubics(object.pathData); replace({ ...object, ...converted }, "Convert path arcs to cubics"); }}>Convert arcs to editable curves</button>}
              <div className="path-topology-row">
                <label>
                  <span>Cut anchor</span>
                  <input
                    aria-label="Path split anchor"
                    type="number"
                    min={pathSplitMinimum}
                    max={Math.max(pathSplitMinimum, pathSplitMaximum)}
                    value={selectedSplitNode}
                    disabled={pathSplitMaximum < pathSplitMinimum}
                    ref={bindObjectField('path-split-anchor')}
                    onChange={(event) => { if (event?.defaultPrevented) return; if (!ownsObjectField('path-split-anchor', event.currentTarget)) return; setPathSplitNode(Number(event.currentTarget.value)); }}
                  />
                  <small>of {Math.max(0, pathNodeCount - 1)}</small>
                </label>
                <button
                  disabled={pathSplitMaximum < pathSplitMinimum}
                  onClick={(event) => { if (event?.defaultPrevented) return; return void splitSelectedPath(); }}
                >
                  {object.closed ? "Cut open" : "Split path"}
                </button>
                {pathObjects.length === 2 && (
                  <button onClick={(event) => { if (event?.defaultPrevented) return; return void joinSelectedPaths(); }}>
                    Join nearest ends
                  </button>
                )}
              </div>
              <small>
                Node tool: Alt-click curve to add · Ctrl-click node to delete · double-click to smooth/corner · Shift-drag handle to mirror. Joining retains the most recently selected path's style.
              </small>
            </div>
          )}
          <div className="section-heading">
            <span>Materials</span>
            <small>Editable stack</small>
          </div>
          <button
            className="material-preset-button"
            onClick={(event) => { if (event?.defaultPrevented) return; return void applyPolishedGold(); }}
          >
            <span className="material-swatch gold" />
            <span>
              <strong>Polished Gold</strong>
              <small>Masked bands · sheen · rim · depth</small>
            </span>
            <Sparkles size={14} />
          </button>
        </>
      )}
      {objects.length === 2 && (
        <>
          <div className="section-heading">
            <span>Path boolean</span>
          </div>
          <div className="boolean-grid">
            {(["union", "subtract", "intersect", "exclude"] as const).map(
              (mode) => (
                <button key={mode} onClick={(event) => { if (event?.defaultPrevented) return; return void boolean(mode); }}>
                  {mode}
                </button>
              ),
            )}
          </div>
        </>
      )}
      <label className="field">
        <span>Object mask</span>
        <select
          value={object.maskObjectId ?? ""}
          ref={bindObjectField('mask')}
          onChange={(event) => { if (event?.defaultPrevented) return; if (ownsObjectField('mask', event.currentTarget)) replace({ ...object, maskObjectId: event.currentTarget.value || undefined }, "Set object mask"); }}
        >
          <option value="">None</option>
          {maskCandidates.map((entry) => (
              <option value={entry.id} key={entry.id}>
                {entry.name}
              </option>
            ))}
        </select>
      </label>
      <div className="mask-actions">
        {selectionMask && <button onClick={(event) => { if (event?.defaultPrevented) return; const targets = objects.slice(0, -1); const operations: CanvasOperation[] = targets.map((entry) => ({ kind: "illustration.object.replace", object: { ...entry, maskObjectId: selectionMask.id }, expectedRevision: entry.revision })); operations.push({ kind: "illustration.object.replace", object: { ...selectionMask, visible: false }, expectedRevision: selectionMask.revision }); void applySelection("Mask selected objects", operations, () => setSelected(targets.map((entry) => entry.id))); }}><Layers3 size={12} /> Use top object as mask</button>}
        {objects.some((entry) => entry.maskObjectId) && <button onClick={(event) => { if (event?.defaultPrevented) return; return void apply("Clear object masks", objects.filter((entry) => entry.maskObjectId).map((entry) => ({ kind: "illustration.object.replace", object: { ...entry, maskObjectId: undefined }, expectedRevision: entry.revision }))); }}>Clear selected masks</button>}
      </div>
      <div className="section-heading">
        <span>Appearance</span>
      </div>
      <label className="field">
        <span>Object blur · {Math.round(object.blur ?? 0)} px</span>
        <input
          type="range"
          min="0"
          max="40"
          step="0.25"
          value={object.blur ?? 0}
          ref={bindObjectField('blur')}
          onChange={(event) => { if (event?.defaultPrevented) return; if (ownsObjectField('blur', event.currentTarget)) replace({ ...object, blur: Math.max(0, Number(event.currentTarget.value)) }, "Change object blur"); }}
        />
      </label>
      <MapSetupDisclosure
        label="Object shadow"
        idPrefix="illustration-shadow"
        expanded={illustrationShadowExpanded}
        summary={object.shadow ? "Offset " + object.shadow.offsetX + ", " + object.shadow.offsetY + " px · blur " + object.shadow.blur + " px" : "No shadow"}
        onExpandedChange={(expanded) => {
          const state = useEditorStore.getState();
          state.setWorkspaceLayoutPreferences({ ...state.workspaceLayoutPreferences, paletteCyclesExpanded: state.workspaceLayoutPreferences.paletteCyclesExpanded ?? true, tilesetSetupExpanded: state.workspaceLayoutPreferences.tilesetSetupExpanded ?? true, illustrationGuidesExpanded: state.workspaceLayoutPreferences.illustrationGuidesExpanded ?? true, illustrationLayerFiltersExpanded: state.workspaceLayoutPreferences.illustrationLayerFiltersExpanded ?? true, illustrationObjectFiltersExpanded: state.workspaceLayoutPreferences.illustrationObjectFiltersExpanded ?? true, illustrationTextStyleExpanded: state.workspaceLayoutPreferences.illustrationTextStyleExpanded ?? true, illustrationShadowExpanded: expanded });
        }}
      >
      <div className="transform-grid">
        <label>
          <span>Blur</span>
          <InspectorNumberInput
            key={JSON.stringify([document.id, object.id, "shadow-blur"])}
            aria-label="Object shadow blur"
            min={0}
            value={object.shadow?.blur ?? 0}
            onCommit={(value) =>
              replaceShadow(
                {
                  ...object,
                  shadow: {
                    color: object.shadow?.color ?? "#00000055",
                    blur: value,
                    offsetX: object.shadow?.offsetX ?? 0,
                    offsetY: object.shadow?.offsetY ?? 4,
                  },
                },
                "Change shadow",
              )
            }
          />
        </label>
        <label>
          <span>Offset Y</span>
          <InspectorNumberInput
            key={JSON.stringify([document.id, object.id, "shadow-offset-y"])}
            aria-label="Object shadow Y offset"
            value={object.shadow?.offsetY ?? 4}
            onCommit={(value) =>
              replaceShadow(
                {
                  ...object,
                  shadow: {
                    color: object.shadow?.color ?? "#00000055",
                    blur: object.shadow?.blur ?? 8,
                    offsetX: object.shadow?.offsetX ?? 0,
                    offsetY: value,
                  },
                },
                "Change shadow",
              )
            }
          />
        </label>
      </div>
      </MapSetupDisclosure>
      <MapSetupDisclosure
        label="Object filters"
        idPrefix="illustration-object-filters"
        expanded={illustrationObjectFiltersExpanded}
        summary={(object.filters?.length ?? 0) + " filter" + ((object.filters?.length ?? 0) === 1 ? "" : "s")}
        onExpandedChange={(expanded) => {
          const state = useEditorStore.getState();
          state.setWorkspaceLayoutPreferences({ ...state.workspaceLayoutPreferences, paletteCyclesExpanded: state.workspaceLayoutPreferences.paletteCyclesExpanded ?? true, tilesetSetupExpanded: state.workspaceLayoutPreferences.tilesetSetupExpanded ?? true, illustrationGuidesExpanded: state.workspaceLayoutPreferences.illustrationGuidesExpanded ?? true, illustrationLayerFiltersExpanded: state.workspaceLayoutPreferences.illustrationLayerFiltersExpanded ?? true, illustrationObjectFiltersExpanded: expanded });
        }}
      >
        <ObjectFilterStack object={object} onReplace={replace} />
      </MapSetupDisclosure>
      {object.type === "text" && (
        <TextInspector key={JSON.stringify([document.id, object.id, "text"])} object={object} onReplace={replace} />
      )}
      {object.type === "image" && (
        <>
          <ImageCropFields
            key={JSON.stringify([document.id, object.id, "crop-fields"])}
            object={object}
            onApply={(next) => replace(next, "Set numeric image crop")}
          />
          <button
            className="crop-button"
            onClick={(event) => { if (event?.defaultPrevented) return; return replace(
                object.crop ? resetImageCrop(object) : cropImageToAspect(object, 1),
                object.crop ? "Reset image crop" : "Square crop image",
              ); }
            }
          >
            {object.crop ? "Reset to full image" : "Square crop"}
          </button>
          <div className="crop-aspect-grid">
            {[{ label: "1:1", value: 1 }, { label: "4:3", value: 4 / 3 }, { label: "3:2", value: 3 / 2 }, { label: "16:9", value: 16 / 9 }].map((preset) => <button key={preset.label} onClick={(event) => { if (event?.defaultPrevented) return; return replace(cropImageToAspect(object, preset.value), `Crop image ${preset.label}`); }}>{preset.label}</button>)}
          </div>
          <small className="crop-summary">{object.crop ? `Source crop ${object.crop.x.toFixed(1)}, ${object.crop.y.toFixed(1)} · ${object.crop.width.toFixed(1)} × ${object.crop.height.toFixed(1)} px` : `Full source ${object.sourceWidth ?? object.width} × ${object.sourceHeight ?? object.height} px`} · drag on canvas with Crop; hold Shift to preserve the current aspect.</small>
        </>
      )}
    </div>
  );
}

function TilemapLayerOffsetEditor({
  layer,
  sourceKey,
  onApply,
  onInvalid,
}: {
  layer: TilemapLayer;
  sourceKey: string;
  onApply: (offsetX: number, offsetY: number) => Promise<boolean> | boolean | undefined;
  onInvalid: () => void;
}) {
  type Draft = { sourceKey: string; x: string; y: string; originalX: number; originalY: number; commit: typeof onApply };
  const [draft, setDraft, draftRef] = usePointerState<Draft | undefined>(undefined);
  const [pending, setPending, pendingRef] = usePointerState(false);
  const [error, setError] = useState<string>();
  const owner = useRef({ mounted: true, sourceKey });
  const offsetFieldsRef = useRef<Partial<Record<'x' | 'y', { source: HTMLInputElement; lease: object }>>>({});
  const offsetFieldLease = {};
  const bindOffsetField = (axis: 'x' | 'y') => (source: HTMLInputElement | null) => { if (source) offsetFieldsRef.current[axis] = { source, lease: offsetFieldLease }; else if (offsetFieldsRef.current[axis]?.lease === offsetFieldLease) offsetFieldsRef.current[axis] = undefined; };
  const ownsOffsetField = (axis: 'x' | 'y', source: HTMLInputElement) => owner.current.mounted && !pendingRef.current && owner.current.sourceKey === sourceKey && source.isConnected && !source.disabled && !source.readOnly && offsetFieldsRef.current[axis]?.source === source && offsetFieldsRef.current[axis]?.lease === offsetFieldLease;
  const offsetActionsRef = useRef<Partial<Record<'apply' | 'reset', { source: HTMLButtonElement; lease: object }>>>({});
  const bindOffsetAction = (action: 'apply' | 'reset') => (source: HTMLButtonElement | null) => { if (source) offsetActionsRef.current[action] = { source, lease: offsetFieldLease }; else if (offsetActionsRef.current[action]?.lease === offsetFieldLease) offsetActionsRef.current[action] = undefined; };
  const ownsOffsetAction = (action: 'apply' | 'reset', source: HTMLButtonElement) => owner.current.mounted && !pendingRef.current && owner.current.sourceKey === sourceKey && source.isConnected && !source.disabled && offsetActionsRef.current[action]?.source === source && offsetActionsRef.current[action]?.lease === offsetFieldLease;
  useLayoutEffect(() => { owner.current = { mounted: true, sourceKey }; });
  useLayoutEffect(() => () => { owner.current.mounted = false; }, []);
  const changeDraft = (axis: 'x' | 'y', value: string) => {
    if (!owner.current.mounted || pendingRef.current || owner.current.sourceKey !== sourceKey) return;
    const original = draftRef.current ?? { sourceKey, x: String(layer.offsetX), y: String(layer.offsetY), originalX: layer.offsetX, originalY: layer.offsetY, commit: onApply };
    setDraft({ ...original, [axis]: value }); setError(undefined);
  };
  const reset = () => { if (owner.current.mounted && !pendingRef.current) { setDraft(undefined); setError(undefined); } };
  const stale = Boolean(draft && draft.sourceKey !== sourceKey);
  const applyDraft = async () => {
    const submitted = draftRef.current;
    if (!owner.current.mounted || pendingRef.current || !submitted) return;
    if (owner.current.sourceKey !== submitted.sourceKey) { setError('The map changed. Reset to the current layer offsets before editing.'); return; }
    const integer = /^-?\d+$/;
    const nextX = integer.test(submitted.x.trim()) ? Number(submitted.x) : Number.NaN;
    const nextY = integer.test(submitted.y.trim()) ? Number(submitted.y) : Number.NaN;
    if (![nextX, nextY].every((value) => Number.isSafeInteger(value) && Math.abs(value) <= MAX_TILEMAP_LAYER_OFFSET)) {
      setError(`Enter whole map pixels from −${MAX_TILEMAP_LAYER_OFFSET.toLocaleString('en-US')} to ${MAX_TILEMAP_LAYER_OFFSET.toLocaleString('en-US')}.`); onInvalid(); return;
    }
    if (nextX === submitted.originalX && nextY === submitted.originalY) { reset(); return; }
    setPending(true); setError(undefined);
    try {
      const confirmed = await submitted.commit(nextX, nextY);
      if (!owner.current.mounted || draftRef.current !== submitted) return;
      if (confirmed) setDraft(undefined);
      else setError('The layer offsets were not applied. Your draft is retained; Reset restores the current values.');
    } catch {
      if (owner.current.mounted) setError('The layer offsets could not be confirmed. Check the layer before trying again; your draft is retained.');
    } finally { if (owner.current.mounted) setPending(false); }
  };
  return <div className="tilemap-layer-offset-editor" aria-busy={pending} onKeyDown={(event) => {
    if (event.defaultPrevented || event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (event.key === 'Escape') {
      const source = event.target;
      if (source instanceof HTMLInputElement) { if (!ownsOffsetField('x', source) && !ownsOffsetField('y', source)) return; }
      else if (source instanceof HTMLButtonElement) { if (!ownsOffsetAction('apply', source) && !ownsOffsetAction('reset', source)) return; }
      else return;
      if (!draftRef.current || pendingRef.current) return; event.preventDefault(); event.stopPropagation(); reset();
    }
    if (event.key === 'Enter' && event.target instanceof HTMLInputElement) { if (!ownsOffsetField('x', event.target) && !ownsOffsetField('y', event.target)) return; event.preventDefault(); event.stopPropagation(); void applyDraft(); }
  }}>
    <div className="two-fields">
      <label className="field"><span>Layer offset X</span><input aria-label="Layer drawing offset X" type="number" step="1" min={-MAX_TILEMAP_LAYER_OFFSET} max={MAX_TILEMAP_LAYER_OFFSET} readOnly={pending} value={draft?.x ?? String(layer.offsetX)} ref={bindOffsetField('x')} onChange={(event) => { if (event?.defaultPrevented) return; if (ownsOffsetField('x', event.currentTarget)) changeDraft('x', event.currentTarget.value); }} /></label>
      <label className="field"><span>Layer offset Y</span><input aria-label="Layer drawing offset Y" type="number" step="1" min={-MAX_TILEMAP_LAYER_OFFSET} max={MAX_TILEMAP_LAYER_OFFSET} readOnly={pending} value={draft?.y ?? String(layer.offsetY)} ref={bindOffsetField('y')} onChange={(event) => { if (event?.defaultPrevented) return; if (ownsOffsetField('y', event.currentTarget)) changeDraft('y', event.currentTarget.value); }} /></label>
    </div>
    <div className="tileset-actions"><button type="button" aria-disabled={pending || !draft || stale} ref={bindOffsetAction('apply')} onClick={(event) => { if (event?.defaultPrevented) return; if (ownsOffsetAction('apply', event.currentTarget)) void applyDraft(); }}>Apply layer offset</button><button type="button" aria-disabled={pending || !draft} ref={bindOffsetAction('reset')} onClick={(event) => { if (event?.defaultPrevented) return; if (ownsOffsetAction('reset', event.currentTarget)) reset(); }}>Reset layer offset</button></div>
    {stale && <small role="status">The map changed. Reset to the current layer offsets before editing.</small>}
    {error && <small role="alert">{error}</small>}
    <small>Signed map pixels · +X right · +Y down. Group offsets add to their descendants.</small>
  </div>;
}

export function PixelLayers({ document, layerButtonRefs }: { document: PixelDocument; layerButtonRefs?: React.RefObject<Map<string, HTMLButtonElement>> }) {
  const asset = document.pixelAssets[document.activeAssetId];
  const mapGeometryOwner = useRef({ mounted: true, pending: false, documentId: document.id, assetId: asset?.id });
  const [mapGeometryPending, setMapGeometryPending] = useState(false);
  useLayoutEffect(() => {
    const owner = { mounted: true, pending: false, documentId: document.id, assetId: asset?.id };
    mapGeometryOwner.current = owner; setMapGeometryPending(false);
    return () => { owner.mounted = false; };
  }, [document.id, asset?.id]);
  const selected = useEditorStore((state) => state.selectedEntityId);
  const selectedMapObjectOwner = useEditorStore((state) => state.selectedMapObjectOwner);
  const setSelectedMapObject = useEditorStore((state) => state.setSelectedMapObject);
  const setSelected = useEditorStore((state) => state.setSelectedEntity);
  const apply = useEditorStore((state) => state.apply);
  const notify = useEditorStore((state) => state.notify);
  const mapSetupExpanded = useEditorStore((state) => state.workspaceLayoutPreferences.mapSetupExpanded);
  const mapModeLeaseRef = useRef<object | undefined>(undefined);
  const mapModeLease = {};
  useLayoutEffect(() => { mapModeLeaseRef.current = mapModeLease; return () => { if (mapModeLeaseRef.current === mapModeLease) mapModeLeaseRef.current = undefined; }; });
  const mapOrientationFieldRef = useRef<{ source: HTMLSelectElement; lease: object } | undefined>(undefined);
  const mapOrientationFieldLease = {};
  const bindMapOrientationField = (source: HTMLSelectElement | null) => { if (source) mapOrientationFieldRef.current = { source, lease: mapOrientationFieldLease }; else if (mapOrientationFieldRef.current?.lease === mapOrientationFieldLease) mapOrientationFieldRef.current = undefined; };
  const ownsMapOrientationField = (source: HTMLSelectElement) => {
    if (!mapSetupExpanded || asset?.type !== "tilemap" || !source.isConnected || source.disabled || mapOrientationFieldRef.current?.source !== source || mapOrientationFieldRef.current?.lease !== mapOrientationFieldLease) return false;
    const owner = mapGeometryOwner.current;
    if (!owner.mounted || owner.pending || owner.documentId !== document.id || owner.assetId !== asset.id) return false;
    const state = useEditorStore.getState(), active = state.snapshot?.activeDocument;
    return state.workspaceLayoutPreferences.mapSetupExpanded && active?.kind === "pixel" && active.id === document.id && active.activeAssetId === asset.id && active.pixelAssets[asset.id]?.type === "tilemap";
  };
  const setWorkspaceLayoutPreferences = useEditorStore((state) => state.setWorkspaceLayoutPreferences);
  const [mapObjectType, setMapObjectType] = useState<"rectangle" | "ellipse" | "polygon" | "polyline">("rectangle");
  const collapsedLayerOwner = JSON.stringify([document.id, asset?.id]);
  const [collapsedLayerChoices, setCollapsedLayerChoices] = useState<Map<string, Set<string>>>(() => new Map());
  const collapsedLayerIds = collapsedLayerChoices.get(collapsedLayerOwner) ?? new Set<string>();
  const setCollapsedLayerIds = (update: (current: Set<string>) => Set<string>) => {
    setCollapsedLayerChoices((choices) => {
      const next = new Map(choices);
      next.set(collapsedLayerOwner, update(choices.get(collapsedLayerOwner) ?? new Set<string>()));
      return next;
    });
  };
  const ownLayerButtons = useRef(new Map<string, HTMLButtonElement>());
  const layerButtons = layerButtonRefs ?? ownLayerButtons;
  const layerButtonRegistrations = useRef(new WeakMap<Map<string, HTMLButtonElement>, Map<string, object>>());
  const bindLayerButton = (layerId: string) => {
    const registry = layerButtons.current, lease = {};
    let registered: HTMLButtonElement | undefined;
    return (node: HTMLButtonElement | null) => {
      if (node) {
        registered = node;
        let registrations = layerButtonRegistrations.current.get(registry);
        if (!registrations) { registrations = new Map(); layerButtonRegistrations.current.set(registry, registrations); }
        registrations.set(layerId, lease); registry.set(layerId, node);
      } else {
        const registrations = layerButtonRegistrations.current.get(registry);
        if (registrations?.get(layerId) !== lease) return;
        registrations.delete(layerId);
        if (registry.get(layerId) === registered) registry.delete(layerId);
        if (!registrations.size) layerButtonRegistrations.current.delete(registry);
      }
    };
  };
  const layerSearch = useRef<MenuTypeaheadState>({ query: "", at: 0 });
  useLayoutEffect(() => {
    layerSearch.current = { query: "", at: 0 };
    return () => { layerSearch.current = { query: "", at: 0 }; };
  }, [collapsedLayerOwner]);
  const mapObjectButtons = useRef(new Map<string, HTMLButtonElement>());
  const mapObjectCreationButton = useRef<HTMLButtonElement | null>(null);
  const spriteResizeButton = useRef<HTMLButtonElement | null>(null);
  const spriteResizeDraft = useRef({ version: 0 });
  const prepareSpriteResizeFocus = useSpriteResizeFocus(document, asset, spriteResizeButton, spriteResizeDraft);
  const prepareMapObjectDeletionFocus = useMapObjectDeletionFocus(document, asset, selected, mapObjectButtons, layerButtons, selectedMapObjectOwner);
  const prepareMapObjectCreationFocus = useMapObjectCreationFocus(document, asset, selected, mapObjectButtons, mapObjectCreationButton, selectedMapObjectOwner);
  const [, setDraggedLayerId, currentDraggedLayerId] = useSourceDrag<string>(JSON.stringify([document.id, document.revision, asset?.id, asset?.revision]));
  const deletionLifetime = useRef({ mounted: true, pending: false });
  const [deletionPending, setDeletionPending] = useState(false);
  const objectCreationLifetime = useRef<MapObjectCreationLifetime>({ mounted: true, pending: false });
  const [objectCreationPending, setObjectCreationPending] = useState(false);
  useLayoutEffect(() => {
    const lifetime = objectCreationLifetime.current; lifetime.mounted = true;
    return () => { lifetime.mounted = false; lifetime.retire?.(); };
  }, []);
  useEffect(() => {
    const lifetime = deletionLifetime.current; lifetime.mounted = true;
    return () => { lifetime.mounted = false; };
  }, []);
  const mapObjectCreationLeaseRef = useRef<object | undefined>(undefined);
  const mapObjectCreationLease = {};
  useLayoutEffect(() => {
    mapObjectCreationLeaseRef.current = mapObjectCreationLease;
    return () => { if (mapObjectCreationLeaseRef.current === mapObjectCreationLease) mapObjectCreationLeaseRef.current = undefined; };
  });
  const layers =
    asset?.type === "sprite"
      ? Object.values(asset.layers ?? {})
      : asset?.type === "tilemap"
        ? Object.values(asset.layers ?? {})
        : [];
  const layerTable = Object.fromEntries(layers.map((layer) => [layer.id, layer]));
  const flattenedLayers = asset?.type === "sprite" || asset?.type === "tilemap" ? flattenLayerTree(layerTable, asset.layerIds, collapsedLayerIds) : [];
  const selectedLayer = asset?.type === "tilemap" ? mapObjectSelectionLayer(document.id, asset, selected, selectedMapObjectOwner) : layers.find((layer) => layer.id === selected);
  const mapObjectSelection = asset?.type === "tilemap" ? resolveMapObjectSelection(document.id, asset, selected, selectedMapObjectOwner) : undefined;
  const mapObjectSearch = useRef<MenuTypeaheadState>({ query: "", at: 0 });
  useLayoutEffect(() => {
    mapObjectSearch.current = { query: "", at: 0 };
    return () => { mapObjectSearch.current = { query: "", at: 0 }; };
  }, [document.id, asset?.id, selectedLayer?.id]);
  const layerGroupFieldRef = useRef<{ source: HTMLSelectElement; lease: object } | undefined>(undefined);
  const layerGroupFieldLease = {};
  const bindLayerGroupField = (source: HTMLSelectElement | null) => { if (source) layerGroupFieldRef.current = { source, lease: layerGroupFieldLease }; else if (layerGroupFieldRef.current?.lease === layerGroupFieldLease) layerGroupFieldRef.current = undefined; };
  const ownsLayerInspectorField = (source: HTMLInputElement | HTMLSelectElement | HTMLButtonElement, registration: { source: HTMLInputElement | HTMLSelectElement | HTMLButtonElement; lease: object } | undefined, lease: object) => {
    if (!selectedLayer || !source.isConnected || source.disabled || registration?.source !== source || registration?.lease !== lease) return false;
    const owner = mapGeometryOwner.current;
    if (!owner.mounted || owner.documentId !== document.id || owner.assetId !== asset.id) return false;
    const state = useEditorStore.getState(), active = state.snapshot?.activeDocument;
    return state.selectedMapObjectOwner === selectedMapObjectOwner && state.selectedEntityId === selected && active?.kind === "pixel" && active.id === document.id && active.revision === document.revision && active.activeAssetId === asset.id && active.pixelAssets[asset.id]?.type === asset.type && active.pixelAssets[asset.id]?.revision === asset.revision;
  };
  const ownsLayerGroupField = (source: HTMLSelectElement) => ownsLayerInspectorField(source, layerGroupFieldRef.current, layerGroupFieldLease);
  const layerOpacityFieldRef = useRef<{ source: HTMLInputElement; lease: object } | undefined>(undefined);
  const layerOpacityFieldLease = {};
  const bindLayerOpacityField = (source: HTMLInputElement | null) => { if (source) layerOpacityFieldRef.current = { source, lease: layerOpacityFieldLease }; else if (layerOpacityFieldRef.current?.lease === layerOpacityFieldLease) layerOpacityFieldRef.current = undefined; };
  const ownsLayerOpacityField = (source: HTMLInputElement) => ownsLayerInspectorField(source, layerOpacityFieldRef.current, layerOpacityFieldLease);
  const layerBlendFieldRef = useRef<{ source: HTMLSelectElement; lease: object } | undefined>(undefined);
  const layerBlendFieldLease = {};
  const bindLayerBlendField = (source: HTMLSelectElement | null) => { if (source) layerBlendFieldRef.current = { source, lease: layerBlendFieldLease }; else if (layerBlendFieldRef.current?.lease === layerBlendFieldLease) layerBlendFieldRef.current = undefined; };
  const ownsLayerBlendField = (source: HTMLSelectElement) => ownsLayerInspectorField(source, layerBlendFieldRef.current, layerBlendFieldLease);
  const mapObjectTypeFieldRef = useRef<{ source: HTMLSelectElement; lease: object } | undefined>(undefined);
  const mapObjectTypeFieldLease = {};
  const bindMapObjectTypeField = (source: HTMLSelectElement | null) => { if (source) mapObjectTypeFieldRef.current = { source, lease: mapObjectTypeFieldLease }; else if (mapObjectTypeFieldRef.current?.lease === mapObjectTypeFieldLease) mapObjectTypeFieldRef.current = undefined; };
  const ownsMapObjectTypeField = (source: HTMLSelectElement) => {
    if (asset?.type !== "tilemap" || selectedLayer?.type !== "object" || objectCreationPending || !objectCreationLifetime.current.mounted || objectCreationLifetime.current.pending) return false;
    return ownsLayerInspectorField(source, mapObjectTypeFieldRef.current, mapObjectTypeFieldLease);
  };
  const layerMoveButtonRefs = useRef(new Map<-1 | 1, { source: HTMLButtonElement; lease: object }>());
  const layerMoveButtonLease = {};
  const bindLayerMoveButton = (direction: -1 | 1) => (source: HTMLButtonElement | null) => { if (source) layerMoveButtonRefs.current.set(direction, { source, lease: layerMoveButtonLease }); else if (layerMoveButtonRefs.current.get(direction)?.lease === layerMoveButtonLease) layerMoveButtonRefs.current.delete(direction); };
  const ownsLayerMoveButton = (direction: -1 | 1, source: HTMLButtonElement) => ownsLayerInspectorField(source, layerMoveButtonRefs.current.get(direction), layerMoveButtonLease);
  const layerFocusProps = useLayerListFocus(JSON.stringify([document.id, asset?.id]), flattenedLayers.map(({ entry }) => entry.id), selected, layerButtons);
  if (!asset) return <div className="empty-panel">No active pixel asset.</div>;
  const navigateLayer = (event: React.KeyboardEvent<HTMLButtonElement>, layerId: string) => {
    if (event.defaultPrevented || event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.target !== event.currentTarget || !deletionLifetime.current.mounted) return;
    const navigationKey = ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key);
    if (navigationKey && event.shiftKey) return;
    const live = useEditorStore.getState().snapshot?.activeDocument;
    if (live?.kind !== "pixel" || live.id !== document.id || live.revision !== document.revision || live.activeAssetId !== asset.id) return;
    if (!event.currentTarget.isConnected || event.currentTarget.disabled || layerButtons.current.get(layerId) !== event.currentTarget) return;
    const currentAsset = live.pixelAssets[asset.id];
    if ((currentAsset?.type !== "sprite" && currentAsset?.type !== "tilemap") || currentAsset.type !== asset.type || currentAsset.revision !== asset.revision || !Object.hasOwn(currentAsset.layers, layerId)) return;
    const index = flattenedLayers.findIndex(({ entry }) => entry.id === layerId);
    if (index < 0) return;
    const row = flattenedLayers[index];
    let nextIndex = index; let collapse: boolean | undefined; let nextSearch = layerSearch.current;
    if (!navigationKey) {
      const result = menuTypeahead(event.key, index, flattenedLayers.map(({ entry }) => entry.name), layerSearch.current, event.timeStamp);
      if (!result) return;
      nextSearch = result.state;
      if (result.index === undefined) { layerSearch.current = nextSearch; event.preventDefault(); event.stopPropagation(); return; }
      nextIndex = result.index;
    } else nextSearch = { query: "", at: 0 };
    if (event.key === "ArrowRight") {
      if (row.entry.type === "group") {
        if (collapsedLayerIds.has(layerId)) collapse = false;
        else if (flattenedLayers[index + 1]?.depth > row.depth) nextIndex = index + 1;
      }
    } else if (event.key === "ArrowLeft") {
      if (row.entry.type === "group" && !collapsedLayerIds.has(layerId)) collapse = true;
      else if (row.entry.parentId) {
        const parentIndex = flattenedLayers.findIndex(({ entry }) => entry.id === row.entry.parentId);
        if (parentIndex >= 0) nextIndex = parentIndex;
      }
    } else if (navigationKey) nextIndex = event.key === "Home" ? 0 : event.key === "End" ? flattenedLayers.length - 1 : Math.max(0, Math.min(flattenedLayers.length - 1, index + (event.key === "ArrowDown" ? 1 : -1)));
    const nextId = flattenedLayers[nextIndex].entry.id; const button = layerButtons.current.get(nextId);
    if (!button?.isConnected || button.disabled || !Object.hasOwn(currentAsset.layers, nextId)) return;
    layerSearch.current = nextSearch;
    event.preventDefault(); event.stopPropagation();
    if (collapse !== undefined) setCollapsedLayerIds((current) => { const next = new Set(current); if (collapse) next.add(layerId); else next.delete(layerId); return next; });
    setSelected(nextId); button.focus({ preventScroll: true }); button.scrollIntoView({ block: "nearest", inline: "nearest" });
  };
  const updateAsset = (next: typeof asset, label: string) =>
    apply(label, [
      {
        kind: "pixel.asset.replace",
        asset: next,
        expectedRevision: asset.revision,
      },
    ], document.id, document.revision);
  const deleteAssetSelection = async (next: typeof asset, label: string, removedIds: ReadonlySet<string>, fallback?: string, operations?: CanvasOperation[], onCurrentCommit?: () => void) => {
    const lifetime = deletionLifetime.current;
    if (!lifetime.mounted || lifetime.pending || useEditorStore.getState().selectedMapObjectOwner !== selectedMapObjectOwner) return false;
    const commands: CanvasOperation[] = operations ?? [{ kind: "pixel.asset.replace", asset: next, expectedRevision: asset.revision }];
    lifetime.pending = true; setDeletionPending(true);
    try {
      return await applyPixelDeletionSelection({ getState: useEditorStore.getState, subscribe: useEditorStore.subscribe, isCurrent: () => lifetime.mounted, onCurrentCommit,
        selectionWasRemoved: selectedMapObjectOwner && asset.type === "tilemap" ? mapObjectSelectionRemovedByDeletion(document.id, asset, selectedMapObjectOwner, commands) : undefined }, document, label, commands, removedIds, fallback);
    } finally {
      lifetime.pending = false;
      if (lifetime.mounted) setDeletionPending(false);
    }
  };
  const runMapGeometryAction = async (run: () => Promise<boolean> | boolean | undefined) => {
    const owner = mapGeometryOwner.current;
    const state = useEditorStore.getState(), active = state.snapshot?.activeDocument;
    if (!mapSetupExpanded || !state.workspaceLayoutPreferences.mapSetupExpanded || !owner.mounted || owner.pending || owner.documentId !== document.id || owner.assetId !== asset.id || asset.type !== "tilemap"
      || active?.kind !== "pixel" || active.id !== document.id || active.activeAssetId !== asset.id) return false;
    owner.pending = true; setMapGeometryPending(true);
    try { return Boolean(await run()); }
    catch {
      if (owner.mounted && mapGeometryOwner.current === owner) notify("The map setup edit could not be confirmed. Check the map before trying again.", "warning");
      return false;
    } finally { owner.pending = false; if (owner.mounted && mapGeometryOwner.current === owner) setMapGeometryPending(false); }
  };
  const updateMapMode = (next: typeof asset, label: string) => {
    if (asset.type === "tilemap" && next.type === "tilemap") {
      if (mapModeLeaseRef.current !== mapModeLease) return false;
      return runMapGeometryAction(() => apply(label, [mapModeReplacementOperation(asset, { orientation: next.orientation, infinite: next.infinite })], document.id, document.revision));
    }
    return updateAsset(next, label);
  };
  const updateLayer = (
    layer: PixelLayer | TilemapLayer,
    patch: Partial<PixelLayer | TilemapLayer>,
    label: string,
  ) => {
    const fields = Object.keys(patch);
    if (fields.length && fields.every((field) => ["name", "visible", "locked", "opacity", "blendMode", "offsetX", "offsetY", "parallaxX", "parallaxY"].includes(field))) {
      const owner = mapGeometryOwner.current;
      const active = useEditorStore.getState().snapshot?.activeDocument;
      if (!owner.mounted || owner.documentId !== document.id || owner.assetId !== asset.id || active?.kind !== "pixel" || active.id !== document.id || active.activeAssetId !== asset.id || active.pixelAssets[asset.id]?.type !== asset.type) return false;
      return apply(label, [{ kind: "pixel.layer.metadata.replace", assetId: asset.id, layerId: layer.id, changes: patch, expectedRevision: asset.revision }], document.id, document.revision);
    }
    const objectEdit = asset.type === "tilemap" && "objects" in patch;
    if (objectEdit && useEditorStore.getState().selectedMapObjectOwner !== selectedMapObjectOwner) return;
    if (objectEdit) {
      const active = useEditorStore.getState().snapshot?.activeDocument;
      if (active?.kind !== "pixel" || active.id !== document.id || active.activeAssetId !== asset.id || active.pixelAssets[asset.id]?.revision !== asset.revision) {
        notify("The map changed. Re-select the object layer before editing it.", "warning");
        return;
      }
      const error = mapObjectLayerWriteError(asset, layer.id);
      if (error) { notify(error, "warning"); return; }
      if (fields.length === 1) return apply(label, [mapObjectReplacementOperation(asset, layer.id, (patch as Partial<TilemapLayer>).objects!)], document.id, document.revision);
    }
    const next = structuredClone(asset);
    if (next.type === "sprite" && layer.id in next.layers)
      next.layers[layer.id] = {
        ...next.layers[layer.id],
        ...patch,
      } as PixelLayer;
    if (next.type === "tilemap" && layer.id in next.layers)
      next.layers[layer.id] = {
        ...next.layers[layer.id],
        ...patch,
      } as TilemapLayer;
    return updateAsset(next, label);
  };
  const removeLayer = (layer: PixelLayer | TilemapLayer) => {
    const removing = new Set<string>();
    const collect = (id: string) => {
      removing.add(id);
      for (const childId of (asset.type === "sprite"
        ? asset.layers[id]?.childIds
        : asset.type === "tilemap"
          ? asset.layers[id]?.childIds
          : []) ?? [])
        collect(childId);
    };
    collect(layer.id);
    const editableLayers = layers.filter(
      (entry) => entry.type === "pixel" || entry.type === "tile",
    );
    if (editableLayers.every((entry) => removing.has(entry.id))) {
      notify(
        "This asset must keep at least one editable pixel or tile layer.",
        "warning",
      );
      return;
    }
    const removedSelectionIds = new Set(removing);
    if (asset.type === "tilemap") for (const id of removing) for (const object of asset.layers[id]?.objects ?? []) removedSelectionIds.add(object.id);
    const compact = asset.type === "sprite" || asset.type === "tilemap" ? compactNativePixelLayerDeletion(asset, layer.id) : undefined;
    if (compact) return deleteAssetSelection(asset, `Delete ${layer.name}`, removedSelectionIds, undefined, [compact]);
    const next = structuredClone(asset);
    if (next.type === "sprite") {
      const removedCelIds = new Set(Object.values(next.cels).filter((cel) => removing.has(cel.layerId)).map((cel) => cel.id));
      try {
        materializePixelCelDependents(next, removedCelIds, nowIso());
      } catch (error) {
        notify(error instanceof Error ? error.message : "This layer could not be deleted.", "warning");
        return;
      }
      for (const id of removing) delete next.layers[id];
      next.layerIds = next.layerIds.filter((id) => !removing.has(id));
      for (const celId of removedCelIds) delete next.cels[celId];
      for (const current of Object.values(next.layers ?? {}))
        if (current.childIds)
          current.childIds = current.childIds.filter((id) => !removing.has(id));
    } else if (next.type === "tilemap") {
      for (const id of removing) delete next.layers[id];
      next.layerIds = next.layerIds.filter((id) => !removing.has(id));
      for (const current of Object.values(next.layers))
        if (current.childIds)
          current.childIds = current.childIds.filter((id) => !removing.has(id));
    }
    return deleteAssetSelection(next, `Delete ${layer.name}`, removedSelectionIds);
  };
  const moveLayer = (layer: PixelLayer | TilemapLayer, parentId?: string, index?: number) => {
    if (asset.type !== "sprite" && asset.type !== "tilemap") return;
    try {
      planLayerTreeMove(asset.layers, asset.layerIds, layer.id, parentId, index);
      return apply("Move layer", [{ kind: "pixel.layer.move", assetId: asset.id, layerId: layer.id, parentId, index, expectedRevision: asset.revision }], document.id, document.revision);
    } catch (error) {
      notify(error instanceof Error ? error.message : "This layer could not be moved.", "warning");
      return false;
    }
  };
  const dropLayer = (event: React.DragEvent<HTMLDivElement>, target: PixelLayer | TilemapLayer) => {
    const sourceId = currentDraggedLayerId(); if (!sourceId) return;
    event.preventDefault(); event.stopPropagation(); const source = layerTable[sourceId]; setDraggedLayerId(undefined); if (!source || source.id === target.id) return;
    if (event.altKey && target.type === "group") { if (moveLayer(source, target.id) === false) return; setCollapsedLayerIds((current) => { const next = new Set(current); next.delete(target.id); return next; }); return; }
    const siblings = target.parentId ? layerTable[target.parentId]?.childIds ?? [] : asset.type === "sprite" || asset.type === "tilemap" ? asset.layerIds : []; const targetIndex = siblings.indexOf(target.id); const sourceIndex = siblings.indexOf(source.id); const adjustedTarget = sourceIndex >= 0 && sourceIndex < targetIndex ? targetIndex - 1 : targetIndex; const bounds = event.currentTarget.getBoundingClientRect(); const visuallyAbove = event.clientY < bounds.top + bounds.height / 2; moveLayer(source, target.parentId, Math.max(0, adjustedTarget + (visuallyAbove ? 1 : 0)));
  };
  const selectedLayerDescendants = selectedLayer ? layerTreeDescendants(layerTable, selectedLayer.id) : new Set<string>();
  const moveSelectedLayerBy = (direction: -1 | 1) => {
    if (!selectedLayer || (asset.type !== "sprite" && asset.type !== "tilemap") || !deletionLifetime.current.mounted || deletionLifetime.current.pending) return;
    const index = layerSiblingMoveIndex(layerTable, asset.layerIds, selectedLayer.id, direction);
    if (index !== undefined) return moveLayer(selectedLayer, selectedLayer.parentId, index);
  };
  const selectedTileObject = asset.type === "tilemap" && selectedLayer?.type === "object"
    ? mapObjectSelection?.object.type === "tile" ? mapObjectSelection.object : undefined
    : undefined;
  const addMapObject = async (button: HTMLButtonElement) => {
    const lifetime = objectCreationLifetime.current;
    if (asset.type !== "tilemap" || selectedLayer?.type !== "object" || !lifetime.mounted || lifetime.pending || !button.isConnected || button.disabled || mapObjectCreationButton.current !== button || mapObjectCreationLeaseRef.current !== mapObjectCreationLease) return;
    const completion = prepareMapObjectCreationFocus(selectedLayer.id, button);
    setObjectCreationPending(true);
    try { await createSelectedMapObject(useEditorStore, lifetime, document, asset, selectedLayer.id, mapObjectType, completion); }
    finally { completion?.dispose(); if (lifetime.mounted) setObjectCreationPending(false); }
  };
  const selectedMapShape = asset.type === "tilemap" && selectedLayer?.type === "object"
    ? mapObjectSelection?.object
    : undefined;
  const tileObjectLayerError = asset.type === "tilemap" && selectedLayer?.type === "object"
    ? mapObjectLayerWriteError(asset, selectedLayer.id) : undefined;
  const tileObjectIdentity = asset.type === "tilemap" && selectedTileObject ? (() => {
    const decoded = decodeTiledGid(selectedTileObject.gid);
    const resolved = resolveTilesetForGid(document, asset, decoded.gid);
    if (!resolved) return `Unresolved raw GID ${selectedTileObject.gid}`;
    const flags = [decoded.diagonal && "D", decoded.hFlip && "H", decoded.vFlip && "V"].filter(Boolean).join("+") || "ordinary";
    return `${resolved.tileset.name} · tile ${resolved.localId} · ${flags}`;
  })() : "";
  const replaceTileObject = (object: TileMapObject, label: string) => {
    if (asset.type !== "tilemap" || selectedLayer?.type !== "object") return;
    let current: TileMapObject;
    try { current = requireWritableTileObject(asset, selectedLayer.id, object.id); }
    catch (error) { notify(error instanceof Error ? error.message : "This object layer is not writable.", "warning"); return; }
    if (object.gid !== current.gid || object.type !== current.type) { notify("Tile-object identity changed before the edit; re-select it and try again.", "warning"); return; }
    return updateLayer(selectedLayer, { objects: (selectedLayer.objects ?? []).map((entry) => entry.id === object.id ? object : entry) }, label);
  };
  const deleteMapObject = (object: MapObject, button?: HTMLButtonElement) => {
    if (asset.type !== "tilemap" || selectedLayer?.type !== "object") return;
    const error = mapObjectLayerWriteError(asset, selectedLayer.id);
    if (error) { notify(error, "warning"); return; }
    if (object.type === "tile") {
      try { requireWritableTileObject(asset, selectedLayer.id, object.id); }
      catch (error) { notify(error instanceof Error ? error.message : "This tile object is not writable.", "warning"); return; }
    }
    const objects = (selectedLayer.objects ?? []).filter((entry) => entry.id !== object.id);
    const completion = button ? prepareMapObjectDeletionFocus(selectedLayer.id, object.id, button) : undefined;
    return deleteAssetSelection(asset, "Delete map object", new Set([object.id]), selectedLayer.id, [mapObjectReplacementOperation(asset, selectedLayer.id, objects)], completion).finally(() => completion?.dispose());
  };
  const selectMapObject = (objectId: string) => {
    if (!deletionLifetime.current.mounted || asset.type !== "tilemap" || selectedLayer?.type !== "object") return;
    const state = useEditorStore.getState(); const live = state.snapshot?.activeDocument;
    if (state.selectedMapObjectOwner !== selectedMapObjectOwner || live?.kind !== "pixel" || live.id !== document.id || live.revision !== document.revision || live.activeAssetId !== asset.id) return;
    if (!selectedLayer.objects?.some((object) => object.id === objectId)) return;
    mapObjectSearch.current = { query: "", at: 0 };
    setSelectedMapObject({ documentId: document.id, mapId: asset.id, layerId: selectedLayer.id, objectId });
  };
  const navigateMapObject = (event: React.KeyboardEvent<HTMLButtonElement>, objectId: string) => {
    if (event.defaultPrevented || event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.target !== event.currentTarget) return;
    if (!deletionLifetime.current.mounted || asset.type !== "tilemap" || selectedLayer?.type !== "object") return;
    const navigationKey = ["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key);
    if (navigationKey && event.shiftKey) return;
    const state = useEditorStore.getState(); const live = state.snapshot?.activeDocument;
    if (state.selectedMapObjectOwner !== selectedMapObjectOwner || live?.kind !== "pixel" || live.id !== document.id || live.revision !== document.revision || live.activeAssetId !== asset.id || live.pixelAssets[asset.id]?.revision !== asset.revision) return;
    if (!event.currentTarget.isConnected || mapObjectButtons.current.get(objectId) !== event.currentTarget) return;
    const objects = selectedLayer.objects ?? []; const index = objects.findIndex((object) => object.id === objectId);
    if (index < 0) return;
    let nextIndex: number;
    if (navigationKey) {
      mapObjectSearch.current = { query: "", at: 0 };
      nextIndex = event.key === "Home" ? 0 : event.key === "End" ? objects.length - 1 : Math.max(0, Math.min(objects.length - 1, index + (event.key === "ArrowDown" ? 1 : -1)));
    } else {
      const result = menuTypeahead(event.key, index, objects.map((object) => object.type === "tile" && object.name ? object.name : object.type), mapObjectSearch.current, event.timeStamp);
      if (!result) return;
      mapObjectSearch.current = result.state;
      if (result.index === undefined) { event.preventDefault(); event.stopPropagation(); return; }
      nextIndex = result.index;
    }
    const nextId = objects[nextIndex].id; const button = mapObjectButtons.current.get(nextId);
    if (!button?.isConnected) return;
    event.preventDefault(); event.stopPropagation();
    setSelectedMapObject({ documentId: document.id, mapId: asset.id, layerId: selectedLayer.id, objectId: nextId }); button.focus({ preventScroll: true }); button.scrollIntoView({ block: "nearest", inline: "nearest" });
  };
  if (asset.type === "tileset")
    return <TilesetPanel key={JSON.stringify([document.id, asset.id])} document={document} tileset={asset} />;
  return (
    <>
      <div className="asset-heading">
        <span className={`asset-kind ${asset.type}`}>
          <Grid3X3 size={15} />
        </span>
        <span>
          <strong>{asset.name}</strong>
          <small>{asset.type}</small>
        </span>
      </div>
      {asset.type === "sprite" && (
        <details className="studio-section" key={asset.id}>
          <summary>Resize canvas <small>{asset.width} × {asset.height} px</small></summary>
        <PixelCanvasSizeEditor
          key={JSON.stringify([document.id, pixelCanvasSizeEditorKey(asset)])}
          sprite={asset}
          resizeButtonRef={spriteResizeButton}
          draftVersion={spriteResizeDraft}
          onResize={async (width, height, button) => {
            const focus = prepareSpriteResizeFocus(width, height, button);
            try {
              const confirmed = await updateAsset(resizePixelSpriteCanvas(asset, width, height), "Resize sprite canvas");
              if (confirmed) focus?.();
              return confirmed;
            } finally { focus?.dispose(); }
          }}
        />
        </details>
      )}
      {asset.type === "tilemap" && <MapSetupDisclosure
        expanded={mapSetupExpanded}
        summary={`${asset.infinite ? "Sparse infinite" : "Finite"} · ${asset.orientation} · ${asset.width}×${asset.height} cells · ${asset.tileWidth}×${asset.tileHeight} px`}
        onExpandedChange={(expanded) => {
          const state = useEditorStore.getState();
          setWorkspaceLayoutPreferences({ ...state.workspaceLayoutPreferences, mapSetupExpanded: expanded });
        }}
      ><div className="tilemap-settings" key={JSON.stringify([document.id, asset.id])}>
        <div className="section-heading"><span>Map geometry</span><small>{asset.infinite ? "Sparse infinite chunks" : "Finite bounds"}</small></div>
        <div className="tilemap-setting-grid">
          <label className="field"><span>Width</span><ConfirmedNumberInput key={JSON.stringify([document.id, asset.id, "width"])} aria-label="Map width" pending={mapGeometryPending} min={1} max={1048576} integer value={asset.width} onCommit={(width) => runMapGeometryAction(() => apply("Resize tilemap width", [mapGeometryReplacementOperation(asset, { width })], document.id, document.revision))} /></label>
          <label className="field"><span>Height</span><ConfirmedNumberInput key={JSON.stringify([document.id, asset.id, "height"])} aria-label="Map height" pending={mapGeometryPending} min={1} max={1048576} integer value={asset.height} onCommit={(height) => runMapGeometryAction(() => apply("Resize tilemap height", [mapGeometryReplacementOperation(asset, { height })], document.id, document.revision))} /></label>
          <label className="field"><span>Tile width</span><ConfirmedNumberInput key={JSON.stringify([document.id, asset.id, "tileWidth"])} aria-label="Map tile width" pending={mapGeometryPending} min={1} max={1024} integer value={asset.tileWidth} onCommit={(tileWidth) => runMapGeometryAction(() => apply("Change map tile width", [mapGeometryReplacementOperation(asset, { tileWidth })], document.id, document.revision))} /></label>
          <label className="field"><span>Tile height</span><ConfirmedNumberInput key={JSON.stringify([document.id, asset.id, "tileHeight"])} aria-label="Map tile height" pending={mapGeometryPending} min={1} max={1024} integer value={asset.tileHeight} onCommit={(tileHeight) => runMapGeometryAction(() => apply("Change map tile height", [mapGeometryReplacementOperation(asset, { tileHeight })], document.id, document.revision))} /></label>
          <label className="field"><span>Orientation</span><select value={asset.orientation} aria-disabled={mapGeometryPending || undefined} aria-busy={mapGeometryPending || undefined} onPointerDown={(event) => { if (mapGeometryPending) event.preventDefault(); }} onKeyDown={(event) => { if (mapGeometryPending && event.key !== "Tab") event.preventDefault(); }} ref={bindMapOrientationField} onChange={(event) => { if (event?.defaultPrevented) return; if (!ownsMapOrientationField(event.currentTarget)) return; return updateMapMode({ ...asset, orientation: event.currentTarget.value as typeof asset.orientation }, "Change map orientation"); }}><option value="orthogonal">Orthogonal</option><option value="isometric">Isometric</option></select></label>
          <TilemapStorageChoice
            context="existing"
            pending={mapGeometryPending}
            infinite={asset.infinite}
            width={asset.width}
            height={asset.height}
            tileWidth={asset.tileWidth}
            tileHeight={asset.tileHeight}
            orientation={asset.orientation}
            onChange={(infinite) => updateMapMode(
              { ...asset, infinite },
              infinite ? "Enable infinite map" : "Use finite map",
            )}
          />
        </div>
        <MapPropertyEditor
          key={JSON.stringify([document.id, asset.id, "map-properties"])}
          pending={mapGeometryPending}
          properties={asset.properties}
          onChange={(properties, action) => runMapGeometryAction(() => apply(action === "set" ? "Set map property" : "Delete map property", [mapPropertyReplacementOperation(asset, properties)], document.id, document.revision))}
        />
      </div></MapSetupDisclosure>}
      <div className="panel-list layer-list" key={collapsedLayerOwner}>
        {flattenedLayers.map(({ entry: layer, depth }) => (
          <div
            key={layer.id}
            className={`layer-row ${selectedLayer?.id === layer.id ? "is-selected" : ""}`}
            style={{ marginLeft: depth * 14 }}
            {...layerFocusProps(layer.id)}
            draggable
            onDragStart={() => setDraggedLayerId(layer.id)}
            onDragEnd={() => setDraggedLayerId(undefined)}
            onDragOver={(event) => { if (currentDraggedLayerId()) event.preventDefault(); }}
            onDrop={(event) => dropLayer(event, layer)}
          >
            {layer.type === "group" ? <button type="button" className="layer-collapse" aria-expanded={!collapsedLayerIds.has(layer.id)} aria-label={`${collapsedLayerIds.has(layer.id) ? "Expand" : "Collapse"} ${layer.name}`} title={collapsedLayerIds.has(layer.id) ? "Expand group" : "Collapse group"} onClick={(event) => { if (event?.defaultPrevented) return; return setCollapsedLayerIds((current) => { const next = new Set(current); if (next.has(layer.id)) next.delete(layer.id); else next.add(layer.id); return next; }); }}>{collapsedLayerIds.has(layer.id) ? <ChevronRight size={12} /> : <ChevronDown size={12} />}</button> : <span className="layer-collapse-placeholder" />}
            <button
              className="layer-main"
              aria-pressed={selectedLayer?.id === layer.id}
              aria-keyshortcuts="ArrowUp ArrowDown ArrowLeft ArrowRight Home End"
              ref={bindLayerButton(layer.id)}
              onKeyDown={(event) => navigateLayer(event, layer.id)}
              onBlur={(event) => {
                if (!deletionLifetime.current.mounted || !event.currentTarget.isConnected || event.currentTarget.disabled || layerButtons.current.get(layer.id) !== event.currentTarget) return;
                const live = useEditorStore.getState().snapshot?.activeDocument;
                if (live?.kind !== "pixel" || live.id !== document.id || live.revision !== document.revision || live.activeAssetId !== asset.id) return;
                const currentAsset = live.pixelAssets[asset.id];
                if ((currentAsset?.type !== "sprite" && currentAsset?.type !== "tilemap") || currentAsset.type !== asset.type || currentAsset.revision !== asset.revision || !Object.hasOwn(currentAsset.layers, layer.id)) return;
                if (!(event.relatedTarget instanceof HTMLElement) || !event.relatedTarget.matches(".layer-main") || event.relatedTarget.closest(".layer-list") !== event.currentTarget.closest(".layer-list")) layerSearch.current = { query: "", at: 0 };
              }}
              onClick={(event) => {
                if (event?.defaultPrevented) return;
                if (!deletionLifetime.current.mounted || !event.currentTarget.isConnected || event.currentTarget.disabled || layerButtons.current.get(layer.id) !== event.currentTarget) return;
                const live = useEditorStore.getState().snapshot?.activeDocument;
                if (live?.kind !== "pixel" || live.id !== document.id || live.revision !== document.revision || live.activeAssetId !== asset.id) return;
                const currentAsset = live.pixelAssets[asset.id];
                if ((currentAsset?.type !== "sprite" && currentAsset?.type !== "tilemap") || currentAsset.type !== asset.type || currentAsset.revision !== asset.revision || !Object.hasOwn(currentAsset.layers, layer.id)) return;
                layerSearch.current = { query: "", at: 0 }; setSelected(layer.id);
              }}
            >
              <span className="layer-thumbnail pixel">
                <Grid3X3 size={15} />
              </span>
              <span className="layer-copy">
                <strong>{layer.name}</strong>
                <small>{layer.type}</small>
              </span>
              <span className="layer-opacity">
                {Math.round(layer.opacity * 100)}%
              </span>
            </button>
            <div className="layer-quick-actions">
              <button
                title={layer.visible ? "Hide layer" : "Show layer"}
                onClick={(event) => { if (event?.defaultPrevented) return; return updateLayer(
                    layer,
                    { visible: !layer.visible },
                    layer.visible ? "Hide layer" : "Show layer",
                  ); }
                }
              >
                {layer.visible ? <Eye size={13} /> : <EyeOff size={13} />}
              </button>
              <button
                title={layer.locked ? "Unlock layer" : "Lock layer"}
                onClick={(event) => { if (event?.defaultPrevented) return; return updateLayer(
                    layer,
                    { locked: !layer.locked },
                    layer.locked ? "Unlock layer" : "Lock layer",
                  ); }
                }
              >
                {layer.locked ? <Lock size={12} /> : <Unlock size={12} />}
              </button>
              <button
                title="Delete layer"
                aria-disabled={deletionPending}
                disabled={layers.length <= 1}
                onClick={(event) => { if (event?.defaultPrevented) return; return removeLayer(layer); }}
              >
                <Trash2 size={12} />
              </button>
            </div>
          </div>
        ))}
      </div>
      {selectedLayer && (
        <div className="layer-inspector" key={JSON.stringify([document.id, asset.id, selectedLayer.id])}>
          <label className="field">
            <span>Name</span>
            <ConfirmedTextInput
              key={JSON.stringify([document.id, asset.id, selectedLayer.id, "name"])}
              aria-label="Layer name"
              maxLength={200}
              value={selectedLayer.name}
              onCommit={(name) => updateLayer(selectedLayer, { name }, "Rename layer")}
            />
          </label>
          <div className="layer-order-controls" role="group" aria-label="Layer stacking order">
            <small>Within the current group</small>
            <button type="button" aria-disabled={deletionPending || layerSiblingMoveIndex(layerTable, asset.layerIds, selectedLayer.id, 1) === undefined} ref={bindLayerMoveButton(1)} onClick={(event) => { if (event?.defaultPrevented) return; if (ownsLayerMoveButton(1, event.currentTarget)) void moveSelectedLayerBy(1); }}><ArrowUp size={13} /> Move up</button>
            <button type="button" aria-disabled={deletionPending || layerSiblingMoveIndex(layerTable, asset.layerIds, selectedLayer.id, -1) === undefined} ref={bindLayerMoveButton(-1)} onClick={(event) => { if (event?.defaultPrevented) return; if (ownsLayerMoveButton(-1, event.currentTarget)) void moveSelectedLayerBy(-1); }}><ArrowDown size={13} /> Move down</button>
          </div>
          <label className="field">
            <span>Group</span>
            <select
              value={selectedLayer.parentId ?? ""}
              ref={bindLayerGroupField}
              onChange={(event) => { if (event?.defaultPrevented) return;
                if (!ownsLayerGroupField(event.currentTarget)) return;
                return moveLayer(selectedLayer, event.currentTarget.value || undefined);
              }}
            >
              <option value="">Root</option>
              {layers
                .filter(
                  (entry) =>
                    entry.type === "group" &&
                    entry.id !== selectedLayer.id &&
                    !selectedLayerDescendants.has(entry.id),
                )
                .map((entry) => (
                  <option key={entry.id} value={entry.id}>
                    {entry.name}
                  </option>
                ))}
            </select>
          </label>
          <label className="field">
            <span>Opacity · {Math.round(selectedLayer.opacity * 100)}%</span>
            <input
              type="range"
              min="0"
              max="100"
              value={Math.round(selectedLayer.opacity * 100)}
              ref={bindLayerOpacityField}
              onChange={(event) => { if (event?.defaultPrevented) return;
                if (!ownsLayerOpacityField(event.currentTarget)) return;
                return updateLayer(selectedLayer, { opacity: Number(event.currentTarget.value) / 100 }, "Change layer opacity");
              }}
            />
          </label>
          {"blendMode" in selectedLayer && (
            <label className="field">
              <span>Blend mode</span>
              <select
                value={selectedLayer.blendMode}
                ref={bindLayerBlendField}
                onChange={(event) => { if (event?.defaultPrevented) return;
                  if (!ownsLayerBlendField(event.currentTarget)) return;
                  return updateLayer(selectedLayer, { blendMode: event.currentTarget.value as PixelLayer["blendMode"] }, "Change blend mode");
                }}
              >
                <option value="normal">Normal</option>
                <option value="multiply">Multiply</option>
                <option value="screen">Screen</option>
                <option value="overlay">Overlay</option>
                <option value="difference">Difference</option>
              </select>
            </label>
          )}
          {"offsetX" in selectedLayer && <TilemapLayerOffsetEditor
            key={JSON.stringify([document.id, asset.id, selectedLayer.id, "offset"])}
            layer={selectedLayer}
            sourceKey={JSON.stringify([document.id, document.revision, asset.id, asset.revision, selectedLayer.id, selectedLayer.revision])}
            onApply={(offsetX, offsetY) => updateLayer(selectedLayer, { offsetX, offsetY }, "Change layer drawing offset")}
            onInvalid={() => notify(`Layer drawing offsets must be whole map pixels from −${MAX_TILEMAP_LAYER_OFFSET.toLocaleString("en-US")} to ${MAX_TILEMAP_LAYER_OFFSET.toLocaleString("en-US")}.`, "warning")}
          />}
          {"parallaxX" in selectedLayer && <div className="two-fields"><label className="field"><span>Parallax X</span><ConfirmedNumberInput key={JSON.stringify([document.id, asset.id, selectedLayer.id, "parallaxX"])} aria-label="Layer parallax X" step={0.1} value={selectedLayer.parallaxX} onCommit={(parallaxX) => updateLayer(selectedLayer, { parallaxX }, "Change layer parallax")} /></label><label className="field"><span>Parallax Y</span><ConfirmedNumberInput key={JSON.stringify([document.id, asset.id, selectedLayer.id, "parallaxY"])} aria-label="Layer parallax Y" step={0.1} value={selectedLayer.parallaxY} onCommit={(parallaxY) => updateLayer(selectedLayer, { parallaxY }, "Change layer parallax")} /></label></div>}
          {selectedLayer.type === "object" && asset.type === "tilemap" && <div className="map-object-editor">
            <div className="section-heading"><span>Map objects</span><small>{selectedLayer.objects?.length ?? 0}</small></div>
            <div className="tileset-actions"><select aria-label="New map object type" disabled={Boolean(tileObjectLayerError) || objectCreationPending} value={mapObjectType} ref={bindMapObjectTypeField} onChange={(event) => { if (event?.defaultPrevented) return; if (!ownsMapObjectTypeField(event.currentTarget)) return; setMapObjectType(event.currentTarget.value as typeof mapObjectType); }}><option value="rectangle">Rectangle</option><option value="ellipse">Ellipse</option><option value="polygon">Polygon</option><option value="polyline">Polyline</option></select><button ref={mapObjectCreationButton} disabled={Boolean(tileObjectLayerError)} aria-disabled={objectCreationPending} onClick={(event) => { if (event?.defaultPrevented) return; void addMapObject(event.currentTarget); }}>+ Object</button></div>
            <small className="collision-selection-note">Changing type uses existing geometry. Use + Object to create a new shape when a conversion is unavailable.</small>
            <div className="collision-list">{(selectedLayer.objects ?? []).map((object, objectIndex) => <div className={"collision-row map-object-row " + (object.type !== "tile" ? "map-shape-row " : "") + (mapObjectSelection?.layerId === selectedLayer.id && mapObjectSelection.object.id === object.id ? "is-selected" : "")} key={object.id} onClick={(event) => { if (event?.defaultPrevented) return; selectMapObject(object.id); }}>
              <button type="button" className="map-object-select" aria-label={`Select map object ${objectIndex + 1}, ${object.type}, ID ${object.id}`} aria-pressed={mapObjectSelection?.layerId === selectedLayer.id && mapObjectSelection.object.id === object.id}
                aria-keyshortcuts="ArrowUp ArrowDown Home End"
                ref={(button) => { if (button) mapObjectButtons.current.set(object.id, button); else mapObjectButtons.current.delete(object.id); }}
                onKeyDown={(event) => navigateMapObject(event, object.id)} onBlur={(event) => {
                  if (!(event.relatedTarget instanceof HTMLElement) || !event.relatedTarget.matches(".map-object-select") || event.relatedTarget.closest(".collision-list") !== event.currentTarget.closest(".collision-list")) mapObjectSearch.current = { query: "", at: 0 };
                }} onClick={(event) => { if (event?.defaultPrevented) return; event.stopPropagation(); selectMapObject(object.id); }}>
                <span>Object {objectIndex + 1} · {object.type === "tile" && object.name ? object.name : object.type}</span>
              </button>
              {object.type === "tile" ? <><span className="tile-object-row-kind" title={`Fixed tile object GID ${object.gid}`}>Tile</span><span className="tile-object-row-summary">{object.name || `GID ${object.gid}`}</span></> : <><MapObjectTypeSelect object={object} label={"Object type " + (objectIndex + 1)} disabled={Boolean(tileObjectLayerError)} onChange={(replacement) => updateLayer(selectedLayer, { objects: selectedLayer.objects!.map((entry) => entry.id === object.id ? replacement : entry) }, "Change map object type")} onInvalid={(message) => notify(message, "warning")} /><div className="map-object-geometry"><label className="map-object-number-field"><span>X</span><ConfirmedNumberInput key={JSON.stringify([document.id, asset.id, selectedLayer.id, object.id, "x"])} disabled={Boolean(tileObjectLayerError)} aria-label={"Object x " + (objectIndex + 1)} step="any" value={object.x} onCommit={(value) => updateLayer(selectedLayer, { objects: selectedLayer.objects!.map((entry) => entry.id === object.id ? { ...entry, x: value } : entry) }, "Move map object")} /></label><label className="map-object-number-field"><span>Y</span><ConfirmedNumberInput key={JSON.stringify([document.id, asset.id, selectedLayer.id, object.id, "y"])} disabled={Boolean(tileObjectLayerError)} aria-label={"Object y " + (objectIndex + 1)} step="any" value={object.y} onCommit={(value) => updateLayer(selectedLayer, { objects: selectedLayer.objects!.map((entry) => entry.id === object.id ? { ...entry, y: value } : entry) }, "Move map object")} /></label><label className="map-object-number-field"><span>Width</span><ConfirmedNumberInput key={JSON.stringify([document.id, asset.id, selectedLayer.id, object.id, "width"])} disabled={Boolean(tileObjectLayerError)} aria-label={"Object width " + (objectIndex + 1)} step="any" min={1} value={object.width ?? 0} onCommit={(value) => updateLayer(selectedLayer, { objects: selectedLayer.objects!.map((entry) => entry.id === object.id ? { ...entry, width: value } : entry) }, "Resize map object")} /></label><label className="map-object-number-field"><span>Height</span><ConfirmedNumberInput key={JSON.stringify([document.id, asset.id, selectedLayer.id, object.id, "height"])} disabled={Boolean(tileObjectLayerError)} aria-label={"Object height " + (objectIndex + 1)} step="any" min={1} value={object.height ?? 0} onCommit={(value) => updateLayer(selectedLayer, { objects: selectedLayer.objects!.map((entry) => entry.id === object.id ? { ...entry, height: value } : entry) }, "Resize map object")} /></label></div></>}<button title="Delete map object" aria-label={`Delete map object ${objectIndex + 1}, ${object.type}, ID ${object.id}`} aria-disabled={deletionPending} disabled={Boolean(tileObjectLayerError)} onClick={(event) => { if (event?.defaultPrevented) return; event.stopPropagation(); void deleteMapObject(object, event.currentTarget); }}><Trash2 size={11} /></button></div>)}</div>
            {selectedMapShape && (selectedMapShape.type === "polygon" || selectedMapShape.type === "polyline") && <CollisionPointEditor
              key={JSON.stringify([document.id, asset.id, selectedLayer.id, selectedMapShape.id, "points"])}
              kind="map object"
              sourceKey={JSON.stringify([document.id, document.revision, asset.id, asset.revision, selectedLayer.id, selectedLayer.revision, selectedMapShape.id])}
              shape={selectedMapShape}
              disabled={Boolean(tileObjectLayerError)}
              onChange={(shape, label) => updateLayer(selectedLayer, { objects: selectedLayer.objects!.map((entry) => entry.id === shape.id ? shape : entry) }, label)}
            />}
            {selectedMapShape && selectedMapShape.type !== "tile" && <MapObjectPropertyEditor
              key={JSON.stringify([document.id, asset.id, selectedLayer.id, selectedMapShape.id, "properties"])}
              shape={selectedMapShape}
              disabled={Boolean(tileObjectLayerError)}
              onChange={(properties, action) => updateLayer(selectedLayer, { objects: selectedLayer.objects!.map((entry) => entry.id === selectedMapShape.id ? { ...entry, properties } : entry) }, action === "set" ? "Set map object property" : "Delete map object property")}
            />}
            {selectedTileObject && <TileMapObjectInspector
              key={JSON.stringify([document.id, asset.id, selectedLayer.id, selectedTileObject.id])}
              object={selectedTileObject}
              identity={tileObjectIdentity}
              disabled={Boolean(tileObjectLayerError)}
              onReplace={replaceTileObject}
              onInvalid={(message) => notify(message, "warning")}
            />}
            {tileObjectLayerError && <p className="tile-object-write-warning" role="status">{tileObjectLayerError}</p>}
          </div>}
        </div>
      )}
    </>
  );
}

function TilesetPanel({
  document,
  tileset,
}: {
  document: PixelDocument;
  tileset: PixelTileset;
}) {
  const tilesetSetupExpanded = useEditorStore((state) => state.workspaceLayoutPreferences.tilesetSetupExpanded ?? true);
  const apply = useEditorStore((state) => state.apply);
  const notify = useEditorStore((state) => state.notify);
  const tilesetActionLifetime = useRef({ mounted: true, pending: false, choice: 0, retire: undefined as (() => void) | undefined });
  const [tilesetActionPending, setTilesetActionPending] = useState(false);
  useEffect(() => {
    const lifetime = tilesetActionLifetime.current; lifetime.mounted = true;
    return () => { lifetime.mounted = false; lifetime.retire?.(); };
  }, []);
  const [selectedTileId, updateSelectedTileId] = useState(0);
  const setSelectedTileId = (tileId: number) => { tilesetActionLifetime.current.choice++; updateSelectedTileId(tileId); };
  const [collisionType, setCollisionType] = useState<"rectangle" | "ellipse" | "polygon" | "polyline">("rectangle");
  const collisionTypeFieldRef = useRef<{ source: HTMLSelectElement; lease: object } | undefined>(undefined);
  const collisionTypeFieldLease = {};
  const bindCollisionTypeField = (source: HTMLSelectElement | null) => { if (source) collisionTypeFieldRef.current = { source, lease: collisionTypeFieldLease }; else if (collisionTypeFieldRef.current?.lease === collisionTypeFieldLease) collisionTypeFieldRef.current = undefined; };
  const ownsCollisionTypeField = (source: HTMLSelectElement) => {
    if (!tilesetActionLifetime.current.mounted || !source.isConnected || source.disabled || collisionTypeFieldRef.current?.source !== source || collisionTypeFieldRef.current?.lease !== collisionTypeFieldLease) return false;
    const active = useEditorStore.getState().snapshot?.activeDocument;
    return active?.kind === "pixel" && active.id === document.id && active.activeAssetId === tileset.id && active.pixelAssets[tileset.id]?.type === "tileset";
  };
  type AtlasSetupFieldSource = HTMLInputElement | HTMLSelectElement;
  const atlasSetupFieldsRef = useRef<Record<string, { source: AtlasSetupFieldSource; lease: object } | undefined>>({});
  const atlasSetupFieldLease = {};
  const bindAtlasSetupField = (key: string) => (source: AtlasSetupFieldSource | null) => { if (source) atlasSetupFieldsRef.current[key] = { source, lease: atlasSetupFieldLease }; else if (atlasSetupFieldsRef.current[key]?.lease === atlasSetupFieldLease) atlasSetupFieldsRef.current[key] = undefined; };
  const ownsAtlasSetupField = (key: string, source: AtlasSetupFieldSource) => {
    if (!tilesetActionLifetime.current.mounted || !tilesetSetupExpanded || !source.isConnected || source.disabled || atlasSetupFieldsRef.current[key]?.source !== source || atlasSetupFieldsRef.current[key]?.lease !== atlasSetupFieldLease) return false;
    const state = useEditorStore.getState(), active = state.snapshot?.activeDocument;
    if (!(state.workspaceLayoutPreferences.tilesetSetupExpanded ?? true)) return false;
    const current = active?.kind === "pixel" && active.id === document.id && active.activeAssetId === tileset.id ? active.pixelAssets[tileset.id] : undefined;
    return current?.type === "tileset" && Boolean(current.spriteAssetId);
  };
  const [selectedCollisionIds, updateSelectedCollisionIds] = useState<string[]>([]);
  const setSelectedCollisionIds = (ids: string[]) => { tilesetActionLifetime.current.choice++; updateSelectedCollisionIds(ids); };
  const [selectedWangSetId, updateSelectedWangSetId] = useState<string>();
  const setSelectedWangSetId = (id: string | undefined) => { tilesetActionLifetime.current.choice++; updateSelectedWangSetId(id); };
  type DrawingOffsetFieldSource = HTMLInputElement;
  const drawingOffsetFieldsRef = useRef<Partial<Record<"x" | "y", { source: DrawingOffsetFieldSource; lease: object }>>>({});
  const drawingOffsetFieldLease = {};
  const bindDrawingOffsetField = (axis: "x" | "y") => (source: DrawingOffsetFieldSource | null) => { if (source) drawingOffsetFieldsRef.current[axis] = { source, lease: drawingOffsetFieldLease }; else if (drawingOffsetFieldsRef.current[axis]?.lease === drawingOffsetFieldLease) drawingOffsetFieldsRef.current[axis] = undefined; };
  const ownsDrawingOffsetField = (axis: "x" | "y", source: DrawingOffsetFieldSource) => {
    if (!tilesetActionLifetime.current.mounted || drawingOffsetPendingRef.current || !tilesetSetupExpanded || !source.isConnected || source.disabled || source.readOnly || drawingOffsetFieldsRef.current[axis]?.source !== source || drawingOffsetFieldsRef.current[axis]?.lease !== drawingOffsetFieldLease) return false;
    const state = useEditorStore.getState(), active = state.snapshot?.activeDocument;
    if (!(state.workspaceLayoutPreferences.tilesetSetupExpanded ?? true)) return false;
    return active?.kind === "pixel" && active.id === document.id && active.activeAssetId === tileset.id && active.pixelAssets[tileset.id]?.type === "tileset";
  };
  const [drawingOffsetDraft, setDrawingOffsetDraft, drawingOffsetDraftRef] = usePointerState<{ tilesetId: string; revision: number; x: string; y: string } | undefined>(undefined);
  const [drawingOffsetPending, setDrawingOffsetPending, drawingOffsetPendingRef] = usePointerState(false);
  const [sourceOpening, setSourceOpening] = useState<ImageCollectionSourceOpening>();
  const [tileMoveOpening, setTileMoveOpening] = useState<ImageCollectionTileMoveOpening>();
  const runTilesetAction = async (run: () => Promise<boolean> | boolean | undefined, onConfirmed: () => void, sourceRevision = document.revision) => {
    const lifetime = tilesetActionLifetime.current;
    const initial = useEditorStore.getState();
    const scopeMatches = () => {
      const active = useEditorStore.getState().snapshot?.activeDocument;
      return lifetime.mounted && active?.kind === "pixel" && active.id === document.id && active.activeAssetId === tileset.id;
    };
    if (lifetime.pending || !scopeMatches()) return false;
    const choice = lifetime.choice; const tool = initial.selectedTool;
    let owned = true;
    const isCurrent = () => {
      const current = useEditorStore.getState(); const revision = current.snapshot?.activeDocument?.revision;
      return owned && scopeMatches() && lifetime.choice === choice && current.selectedTool === tool && (revision === sourceRevision || revision === sourceRevision + 1);
    };
    if (!isCurrent()) return false;
    const unsubscribe = useEditorStore.subscribe(() => { if (!isCurrent()) owned = false; });
    lifetime.retire = () => { owned = false; unsubscribe(); };
    lifetime.pending = true;
    setTilesetActionPending(true);
    try {
      const committed = await run();
      if (committed && isCurrent()) onConfirmed();
      return Boolean(committed);
    } catch {
      if (isCurrent()) notify("The tileset edit could not be confirmed. Check the tileset before trying again.", "warning");
      return false;
    } finally { unsubscribe(); lifetime.retire = undefined; lifetime.pending = false; if (lifetime.mounted) setTilesetActionPending(false); }
  };
  const imageCollection = !tileset.spriteAssetId;
  const activeWangSet = tileset.wangSets.find((set) => set.id === selectedWangSetId) ?? tileset.wangSets[0];
  const addWangColorButton = useRef<HTMLButtonElement>(null);
  const prepareWangColorDeletionFocus = useWangColorDeletionFocus(document, tileset, activeWangSet, addWangColorButton, tilesetActionLifetime);
  const collectionTileIds = imageCollection ? imageCollectionTileIds(tileset) : undefined;
  const tileCount = imageCollection ? collectionTileIds?.length ?? 0 : tileset.columns * tileset.rows;
  const effectiveSelectedTileId = collectionTileIds
    ? collectionTileIds.includes(selectedTileId) ? selectedTileId : collectionTileIds[0]
    : Math.max(0, Math.min(Number.isInteger(selectedTileId) ? selectedTileId : 0, tileCount - 1));
  const replace = (next: PixelTileset, label: string) => {
    const current = useEditorStore.getState().snapshot?.activeDocument;
    if (
      !tilesetActionLifetime.current.mounted || current?.kind !== "pixel" ||
      current.id !== document.id || current.activeAssetId !== tileset.id ||
      current.pixelAssets[tileset.id]?.type !== "tileset" || next.id !== tileset.id
    ) return false;
    let expectedSpriteDependencies: ReturnType<typeof imageCollectionSourceDependencyGuards> | undefined;
    if (imageCollection) {
      const active = useEditorStore.getState().snapshot?.activeDocument;
      if (active?.kind !== "pixel") {
        notify("The active document changed. Re-open the image collection before editing it.", "warning");
        return;
      }
      const guardError = imageCollectionAuthoringGuardError(document, active, tileset.id);
      if (guardError) {
        notify(guardError, "warning");
        return;
      }
      try {
        expectedSpriteDependencies = imageCollectionSourceDependencyGuards(document, tileset);
      } catch (error) {
        notify(error instanceof Error ? error.message : "The image collection source is unavailable.", "warning");
        return;
      }
    }
    return apply(label, [
      {
        kind: "pixel.asset.replace",
        asset: next,
        expectedRevision: tileset.revision,
        ...(expectedSpriteDependencies ? { expectedSpriteDependencies } : {}),
      },
    ], document.id, imageCollection ? undefined : document.revision);
  };
  const replaceWang = (next: PixelTileset, label: string, onConfirmed?: () => void) => {
    if (tilesetActionLifetime.current.pending) return false;
    if (!imageCollection) {
      const commit = () => apply(label, [tilesetWangReplacementOperation(tileset, next.wangSets)], document.id, document.revision);
      return runTilesetAction(commit, onConfirmed ?? (() => {}));
    }
    const active = useEditorStore.getState().snapshot?.activeDocument;
    if (active?.kind !== "pixel" || active.id !== document.id) {
      notify("The active document changed. Re-open the image collection before editing Wang terrain.", "warning");
      return;
    }
    const guardError = imageCollectionAuthoringGuardError(document, active, tileset.id);
    if (guardError) {
      notify(guardError, "warning");
      return;
    }
    try {
      const plan = planImageCollectionWangMutation(active, tileset, next);
      const commit = () => apply(label, [{
        kind: "pixel.asset.replace",
        asset: next,
        expectedRevision: tileset.revision,
        expectedSpriteDependencies: plan.expectedSpriteDependencies,
      }], active.id, plan.expectedDocumentRevision);
      return runTilesetAction(commit, onConfirmed ?? (() => {}), plan.expectedDocumentRevision);
    } catch (error) {
      notify(`${error instanceof Error ? error.message : "The image-collection Wang metadata could not be admitted."} No Wang metadata changed.`, "warning");
    }
  };
  const sourceSprite = tileset.spriteAssetId ? document.pixelAssets[tileset.spriteAssetId] : undefined;
  const selectedTile = tileset.tiles[effectiveSelectedTileId] ?? (!imageCollection ? {
    id: effectiveSelectedTileId,
    sourceX: tileset.margin + effectiveSelectedTileId % tileset.columns * (tileset.tileWidth + tileset.spacing),
    sourceY: tileset.margin + Math.floor(effectiveSelectedTileId / tileset.columns) * (tileset.tileHeight + tileset.spacing),
    probability: 1,
    animation: [],
    collisions: [],
    properties: {},
  } : undefined);
  const addCollisionButton = useRef<HTMLButtonElement>(null);
  const prepareCollisionDeletionFocus = useCollisionDeletionFocus(document, tileset, selectedTile, addCollisionButton, tilesetActionLifetime);
  if (!selectedTile) return <div className="tileset-panel"><div className="asset-heading"><span className="asset-kind tileset"><Grid3X3 size={15} /></span><span><strong>{tileset.name}</strong><small>Image collection unavailable</small></span></div><p className="tileset-slice-summary" role="status">This image collection has no selectable sprite-backed tile. Re-import or repair the source before editing metadata.</p></div>;
  let selectedSource: ReturnType<typeof resolveTilesetTileSource> | undefined;
  try { selectedSource = resolveTilesetTileSource(document, tileset, effectiveSelectedTileId); }
  catch { selectedSource = undefined; }
  if (imageCollection && !selectedSource) return <div className="tileset-panel"><div className="asset-heading"><span className="asset-kind tileset"><Grid3X3 size={15} /></span><span><strong>{tileset.name}</strong><small>Image collection · source unavailable</small></span></div><p className="tileset-slice-summary" role="status">Tile {effectiveSelectedTileId} is missing its sprite source. Metadata and drawing-offset edits are unavailable until the source is restored.</p></div>;
  const selectedVariantGroup = tileVariantGroup(selectedTile);
  const selectedVariantCandidates = tileVariantCandidates(tileset, effectiveSelectedTileId);
  const selectedCollisionSet = new Set(selectedCollisionIds);
  const selectedCollisions = selectedTile.collisions.filter((shape) => selectedCollisionSet.has(shape.id));
  const selectedCollision = selectedCollisions.length === 1 ? selectedCollisions[0] : undefined;
  const updateTile = (patch: ImageCollectionTileMetadataPatch, label: string, onConfirmed?: () => void) => {
    if (tilesetActionLifetime.current.pending) return false;
    const animation = patch.animation;
    if (!imageCollection && animation !== undefined && Object.keys(patch).length === 1) {
      const commit = () => apply(label, [tilesetAnimationReplacementOperation(tileset, selectedTile, animation)], document.id, document.revision);
      return runTilesetAction(commit, onConfirmed ?? (() => {}));
    }
    if (!imageCollection && Object.keys(patch).length > 0 && Object.keys(patch).every(key => key === "probability" || key === "properties" || key === "collisions")) {
      const commit = () => apply(label, [tilesetTileMetadataReplacementOperation(tileset, selectedTile, patch)], document.id, document.revision);
      return runTilesetAction(commit, onConfirmed ?? (() => {}));
    }
    const next = imageCollection
      ? replaceImageCollectionTileMetadata(tileset, effectiveSelectedTileId, patch)
      : structuredClone(tileset);
    if (!imageCollection) next.tiles[effectiveSelectedTileId] = { ...structuredClone(selectedTile), ...patch };
    return runTilesetAction(() => replace(next, label), onConfirmed ?? (() => {}), imageCollection ? useEditorStore.getState().snapshot?.activeDocument?.revision ?? document.revision : document.revision);
  };
  const getDrawingOffsetDraft = () => drawingOffsetDraftRef.current?.tilesetId === tileset.id
    ? drawingOffsetDraftRef.current
    : { tilesetId: tileset.id, revision: tileset.revision, x: String(tileset.tileOffset.x), y: String(tileset.tileOffset.y) };
  const parseDrawingOffsetDraft = (draft: { x: string; y: string }) => {
    const x = Number(draft.x); const y = Number(draft.y);
    return [draft.x, draft.y].every((value) => value.trim())
      && [x, y].every((value) => Number.isInteger(value) && Math.abs(value) <= MAX_TILESET_DRAWING_OFFSET) ? { x, y } : undefined;
  };
  const currentDrawingOffsetDraft = getDrawingOffsetDraft();
  const parsedDrawingOffset = parseDrawingOffsetDraft(currentDrawingOffsetDraft);
  const drawingOffsetDraftIsStale = currentDrawingOffsetDraft.revision !== tileset.revision;
  const drawingOffsetDraftMatchesTileset = Boolean(parsedDrawingOffset
    && parsedDrawingOffset.x === tileset.tileOffset.x
    && parsedDrawingOffset.y === tileset.tileOffset.y);
  const applyDrawingOffset = async () => {
    if (drawingOffsetPendingRef.current || !tilesetActionLifetime.current.mounted) return;
    const submitted = getDrawingOffsetDraft();
    if (submitted.revision !== tileset.revision) {
      notify("The tileset changed while you were editing. Reset the offset fields to the current values before applying.", "warning");
      return;
    }
    const offset = parseDrawingOffsetDraft(submitted);
    if (!offset) {
      notify(`Tileset drawing offsets must be whole pixels from −${MAX_TILESET_DRAWING_OFFSET.toLocaleString("en-US")} to ${MAX_TILESET_DRAWING_OFFSET.toLocaleString("en-US")}.`, "warning");
      return;
    }
    const { x, y } = offset;
    if (x === tileset.tileOffset.x && y === tileset.tileOffset.y) {
      setDrawingOffsetDraft(undefined);
      return;
    }
    setDrawingOffsetPending(true);
    try {
      if (await replace({ ...tileset, tileOffset: { x, y } }, "Change tileset drawing offset")
        && tilesetActionLifetime.current.mounted && drawingOffsetDraftRef.current === submitted) setDrawingOffsetDraft(undefined);
    } catch {
      if (tilesetActionLifetime.current.mounted && drawingOffsetDraftRef.current === submitted) notify("The drawing offset could not be confirmed. Check the tileset before trying again.", "warning");
    } finally { if (tilesetActionLifetime.current.mounted) setDrawingOffsetPending(false); }
  };
  const appendSource = async (opening: ImageCollectionSourceOpening, { sourceIds }: { sourceIds: string[] }) => {
    const active = useEditorStore.getState().snapshot?.activeDocument;
    if (active?.kind !== "pixel") {
      notify("The active document changed. Re-open the image collection before appending a source.", "warning");
      return false;
    }
    const openingError = imageCollectionSourceOpeningGuardError(opening, document, tileset.id)
      ?? imageCollectionSourceOpeningGuardError(opening, active, tileset.id);
    if (openingError) {
      notify(openingError, "warning");
      return false;
    }
    const openingTarget = opening.target;
    if (!openingTarget) {
      notify("The opening image collection is unavailable. Close this chooser and reopen it before trying again.", "warning");
      return false;
    }
    const targetId = openingTarget.id;
    const guardError = imageCollectionAuthoringGuardError(document, active, targetId);
    if (guardError) {
      notify(guardError, "warning");
      return false;
    }
    try {
      const selectedSourceId = sourceIds[0];
      if (!selectedSourceId) throw new Error("Choose one exact sprite source to append.");
      const plan = appendImageCollectionSource(active, targetId, selectedSourceId);
      return await runTilesetAction(() => apply("Append image-collection source", [{
        kind: "pixel.asset.replace",
        asset: plan.tileset,
        expectedRevision: openingTarget.revision,
        expectedSpriteDependencies: plan.expectedSpriteDependencies,
      }], active.id, active.revision), () => {
        setSelectedTileId(plan.tileId);
        setSelectedCollisionIds([]);
      }, active.revision);
    } catch (error) {
      notify(error instanceof Error ? error.message : "The image-collection source could not be appended.", "warning");
      return false;
    }
  };
  const replaceSource = async (opening: ImageCollectionSourceOpening, { sourceIds }: { sourceIds: string[] }) => {
    const active = useEditorStore.getState().snapshot?.activeDocument;
    if (active?.kind !== "pixel") {
      notify("The active document changed. Re-open the image-collection replacement before applying.", "warning");
      return false;
    }
    const openingError = imageCollectionSourceOpeningGuardError(opening, document, tileset.id)
      ?? imageCollectionSourceOpeningGuardError(opening, active, tileset.id);
    if (openingError) {
      notify(openingError, "warning");
      return false;
    }
    const openingTarget = opening.target;
    if (!openingTarget || openingTarget.tileId === undefined || !openingTarget.sourceId || !opening.impact) {
      notify("The opening replacement intent is unavailable. Close this chooser and reopen it before trying again.", "warning");
      return false;
    }
    const guardError = imageCollectionAuthoringGuardError(document, active, openingTarget.id);
    if (guardError) {
      notify(guardError, "warning");
      return false;
    }
    try {
      const selectedSourceId = sourceIds[0];
      if (!selectedSourceId) throw new Error("Choose one exact replacement sprite source.");
      const plan = replaceImageCollectionSource(active, openingTarget.id, openingTarget.tileId, selectedSourceId);
      if (plan.previousSourceId !== openingTarget.sourceId || JSON.stringify(plan.impact) !== JSON.stringify(opening.impact)) {
        throw new Error("The replacement source or document-wide impact changed. Close this chooser and reopen it before trying again.");
      }
      return await runTilesetAction(() => apply("Replace image-collection source", [{
        kind: "pixel.asset.replace",
        asset: plan.tileset,
        expectedRevision: openingTarget.revision,
        expectedSpriteDependencies: plan.expectedSpriteDependencies,
      }], active.id, opening.documentRevision), () => {
        setSelectedTileId(plan.tileId);
        setSelectedCollisionIds([]);
      }, active.revision);
    } catch (error) {
      notify(error instanceof Error ? error.message : "The image-collection source could not be replaced.", "warning");
      return false;
    }
  };
  const removeSource = async (opening: ImageCollectionSourceOpening) => {
    const active = useEditorStore.getState().snapshot?.activeDocument;
    if (active?.kind !== "pixel") {
      notify("The active document changed. Re-open the image-collection removal before applying.", "warning");
      return false;
    }
    const openingError = imageCollectionSourceOpeningGuardError(opening, document, tileset.id)
      ?? imageCollectionSourceOpeningGuardError(opening, active, tileset.id);
    if (openingError) {
      notify(openingError, "warning");
      return false;
    }
    const openingTarget = opening.target;
    if (!openingTarget || openingTarget.tileId === undefined || !openingTarget.sourceId || !opening.removalProof) {
      notify("The opening removal proof is unavailable. Close this chooser and reopen it before trying again.", "warning");
      return false;
    }
    const guardError = imageCollectionAuthoringGuardError(document, active, openingTarget.id);
    if (guardError) {
      notify(guardError, "warning");
      return false;
    }
    try {
      const plan = removeUnusedImageCollectionSource(active, openingTarget.id, openingTarget.tileId);
      if (plan.sourceId !== openingTarget.sourceId || JSON.stringify(plan.proof) !== JSON.stringify(opening.removalProof)) {
        throw new Error("The selected source or unused-reference proof changed. Close this chooser and reopen it before trying again.");
      }
      return await runTilesetAction(() => apply("Remove unused image-collection source", [{
        kind: "pixel.asset.replace",
        asset: plan.tileset,
        expectedRevision: openingTarget.revision,
        expectedSpriteDependencies: plan.expectedSpriteDependencies,
      }], active.id, opening.documentRevision), () => {
        setSelectedTileId(imageCollectionTileIds(plan.tileset)[0]);
        setSelectedCollisionIds([]);
      }, active.revision);
    } catch (error) {
      notify(error instanceof Error ? error.message : "The unused image-collection source could not be removed.", "warning");
      return false;
    }
  };
  const openSourceReplacement = (event?: React.MouseEvent<HTMLButtonElement>) => {
    if (event?.defaultPrevented) return;
    try {
      setSourceOpening(createImageCollectionSourceOpening(document, "replace", { tileset, tileId: effectiveSelectedTileId }));
    } catch (error) {
      notify(error instanceof Error ? error.message : "The document-wide replacement impact could not be counted safely.", "warning");
    }
  };
  const openSourceRemoval = (event?: React.MouseEvent<HTMLButtonElement>) => {
    if (event?.defaultPrevented) return;
    try {
      setSourceOpening(createImageCollectionSourceOpening(document, "remove", { tileset, tileId: effectiveSelectedTileId }));
    } catch (error) {
      notify(error instanceof Error ? error.message : "The selected source could not be proven unused.", "warning");
    }
  };
  const openTileMove = (event?: React.MouseEvent<HTMLButtonElement>) => {
    if (event?.defaultPrevented) return;
    try {
      setTileMoveOpening(createImageCollectionTileMoveOpening(document, tileset, effectiveSelectedTileId));
    } catch (error) {
      notify(error instanceof Error ? error.message : "The selected sparse tile cannot move into an existing gap.", "warning");
    }
  };
  const reviewTileMove = (opening: ImageCollectionTileMoveOpening, destinationTileId: number) => {
    const active = useEditorStore.getState().snapshot?.activeDocument;
    if (active?.kind !== "pixel") throw new Error("The active document changed. Close this move review and reopen it.");
    const openingError = imageCollectionTileMoveOpeningGuardError(opening, document, tileset.id)
      ?? imageCollectionTileMoveOpeningGuardError(opening, active, tileset.id);
    if (openingError) throw new Error(openingError);
    return reviewImageCollectionTileMove(opening, active, destinationTileId);
  };
  const applyTileMove = async (opening: ImageCollectionTileMoveOpening, review: ImageCollectionTileMoveReview) => {
    const active = useEditorStore.getState().snapshot?.activeDocument;
    if (active?.kind !== "pixel") {
      notify("The active document changed. Close this move review and reopen it.", "warning");
      return false;
    }
    const openingError = imageCollectionTileMoveOpeningGuardError(opening, document, tileset.id)
      ?? imageCollectionTileMoveOpeningGuardError(opening, active, tileset.id);
    if (openingError) {
      notify(openingError, "warning");
      return false;
    }
    try {
      const currentReview = reviewImageCollectionTileMove(opening, active, review.destinationTileId);
      if (!imageCollectionTileMoveReviewsMatch(review, currentReview)) {
        throw new Error("The reviewed tile-move impact changed. Close this review, reopen it, and review the exact references again.");
      }
      const plan = planImageCollectionTileIdMove(active, opening.target.id, opening.target.sourceTileId, review.destinationTileId);
      if (JSON.stringify(plan.impact) !== JSON.stringify(review.impact)) {
        throw new Error("The canonical tile-move plan no longer matches the frozen review. Close this review and reopen it.");
      }
      return await runTilesetAction(() => apply(
        "Move image-collection tile ID",
        plan.operations,
        active.id,
        opening.documentRevision,
      ), () => {
        setSelectedTileId(review.destinationTileId);
        setSelectedCollisionIds([]);
      }, active.revision);
    } catch (error) {
      notify(error instanceof Error ? error.message : "The reviewed image-collection tile move could not be applied.", "warning");
      return false;
    }
  };
  const addTerrain = (event?: React.MouseEvent<HTMLButtonElement>) => {
    if (event?.defaultPrevented) return;
    const terrainId = tileset.wangSets.length + 1;
    const colorId = 1;
    const wangSet: WangSet = {
      id: createId("wang"),
      name: `Terrain ${terrainId}`,
      type: "mixed",
      colors: [
        {
          id: colorId,
          name: `Terrain ${terrainId}`,
          color:
            document.palette[
              Math.min(terrainId + 3, document.palette.length - 1)
            ]?.color ?? "#ff6b7a",
          tileId: effectiveSelectedTileId,
          probability: 1,
        },
      ],
      tiles: [
        {
          tileId: effectiveSelectedTileId,
          wangId: [
            colorId,
            colorId,
            colorId,
            colorId,
            colorId,
            colorId,
            colorId,
            colorId,
          ],
        },
      ],
    };
    void replaceWang(upsertWangSet(tileset, wangSet), "Add Wang terrain", () => setSelectedWangSetId(wangSet.id));
  };
  const addCollision = (event?: React.MouseEvent<HTMLButtonElement>) => {
    if (event?.defaultPrevented) return;
    const shape = {
      id: createId("collision"),
      type: collisionType,
      x: 0,
      y: 0,
      width: selectedSource?.rect.width ?? tileset.tileWidth,
      height: selectedSource?.rect.height ?? tileset.tileHeight,
      properties: {},
      ...((collisionType === "polygon" || collisionType === "polyline") ? { points: [{ x: 0, y: 0 }, { x: selectedSource?.rect.width ?? tileset.tileWidth, y: 0 }, { x: selectedSource?.rect.width ?? tileset.tileWidth, y: selectedSource?.rect.height ?? tileset.tileHeight }, { x: 0, y: selectedSource?.rect.height ?? tileset.tileHeight }] } : {}),
    } as (typeof selectedTile)["collisions"][number];
    void updateTile({ collisions: [...selectedTile.collisions, shape] }, "Add tile collision", () => setSelectedCollisionIds([shape.id]));
  };
  const deleteCollisionAction = async (shapeId: string, button: HTMLButtonElement) => {
    if (tilesetActionLifetime.current.pending || !selectedTile.collisions.some(shape => shape.id === shapeId)) return false;
    const focus = prepareCollisionDeletionFocus(shapeId, button);
    try { return await updateTile({ collisions: selectedTile.collisions.filter((shape) => shape.id !== shapeId) }, "Delete collision", () => {
      setSelectedCollisionIds(selectedCollisionIds.filter((id) => id !== shapeId));
      focus?.(tilesetActionLifetime.current.choice);
    }); } finally { focus?.dispose(); }
  };
  const activeTileWangId: WangSet["tiles"][number]["wangId"] = activeWangSet?.tiles.find((tile) => tile.tileId === effectiveSelectedTileId)?.wangId
    ?? [0, 0, 0, 0, 0, 0, 0, 0];
  const updateWangSet = (nextSet: WangSet, label: string) => {
    return replaceWang(upsertWangSet(tileset, nextSet), label);
  };
  const addWangColor = () => {
    if (!activeWangSet || tilesetActionLifetime.current.pending) return;
    const usedIds = new Set(activeWangSet.colors.map((color) => color.id));
    let colorId = 1;
    while (colorId <= 255 && usedIds.has(colorId)) colorId++;
    if (colorId > 255) { notify("This Wang terrain already has 255 colors. Remove a color before adding another.", "warning"); return; }
    void replaceWang(upsertWangColor(tileset, activeWangSet.id, { id: colorId, name: "Terrain " + colorId, color: document.palette[Math.min(colorId + 3, document.palette.length - 1)]?.color ?? "#ff6b7a", tileId: effectiveSelectedTileId, probability: 1 }), "Add Wang color", () => {});
  };
  const updateWangColor = (
    colorIndex: number,
    patch: Partial<Pick<WangSet["colors"][number], "color" | "name" | "probability">>,
    label: string,
  ) => {
    if (!activeWangSet) return;
    return updateWangSet({
      ...activeWangSet,
      colors: activeWangSet.colors.map((entry, index) => index === colorIndex ? { ...entry, ...patch } : entry),
    }, label);
  };
  const deleteWangColorAction = async (colorId: number, button: HTMLButtonElement) => {
    if (!activeWangSet || tilesetActionLifetime.current.pending) return false;
    const focus = prepareWangColorDeletionFocus(colorId, button);
    try { return await replaceWang(deleteWangColor(tileset, activeWangSet.id, colorId), "Delete Wang color", focus ?? (() => {})); }
    finally { focus?.dispose(); }
  };
  const assignWangSlot = (slot: WangSignatureSlotIndex, colorId: number) => {
    if (!activeWangSet) return;
    const wangId = withWangSignatureSlot(activeTileWangId, slot, colorId);
    replaceWang(assignWangTile(tileset, activeWangSet.id, { tileId: effectiveSelectedTileId, wangId }), "Assign Wang terrain slot");
  };
  return (
    <div className="tileset-panel" aria-busy={tilesetActionPending}>
      <div className="asset-heading">
        <span className="asset-kind tileset">
          <Grid3X3 size={15} />
        </span>
        <span>
          <strong>{tileset.name}</strong>
          <small>
            {imageCollection
              ? `Image collection · ${tileCount} sparse PNG tile${tileCount === 1 ? "" : "s"} · ${tileset.columns} display column${tileset.columns === 1 ? "" : "s"}`
              : `${tileset.columns} × ${tileset.rows} · ${tileset.tileWidth} × ${tileset.tileHeight}px`}
          </small>
        </span>
      </div>
      {imageCollection && <><p className="tileset-slice-summary">Choose an exact sparse local ID to preview its own source and edit metadata. Append references one eligible project sprite above the authored span. Replace keeps the selected ID while changing its artwork everywhere. Move deliberately rewrites one non-highest tile and every proven direct reference into an existing gap without changing the span. Remove detaches only a selected tile proven unused.</p><div className="tileset-actions"><button type="button" onClick={(event) => { if (event?.defaultPrevented) return; return setSourceOpening(createImageCollectionSourceOpening(document, "append", { tileset })); }}>Append sprite source</button><button type="button" onClick={openSourceReplacement}>Replace tile {effectiveSelectedTileId} source</button><button type="button" onClick={openTileMove}>Move tile {effectiveSelectedTileId} into gap</button><button type="button" onClick={openSourceRemoval}>Remove unused tile {effectiveSelectedTileId}</button></div></>}
      {!imageCollection && <TilesetSliceEditor key={JSON.stringify([document.id, tileset.id, "slice"])} palette={document.palette} tileset={tileset} sourceSprite={sourceSprite?.type === "sprite" ? sourceSprite : undefined} selectedTileId={effectiveSelectedTileId} onCommit={(next, nextSelectedTileId, impact) => {
        return runTilesetAction(() => replace(next, "Re-slice tileset"), () => {
          const droppedEntries = impact.droppedAnimationFrames + impact.droppedCollisionShapes + impact.droppedCustomProperties + impact.droppedWangColors + impact.droppedWangTiles;
          if (impact.droppedMetadataTiles > 0 || droppedEntries > 0) notify(`Re-sliced after explicit review; ${impact.droppedMetadataTiles} metadata-addressed tile${impact.droppedMetadataTiles === 1 ? "" : "s"} and ${droppedEntries} metadata entr${droppedEntries === 1 ? "y" : "ies"} no longer fit.`, "warning");
          setSelectedTileId(nextSelectedTileId);
          setSelectedCollisionIds([]);
        });
      }} />}
      <div className="section-heading"><span>{imageCollection ? "Sparse tiles" : "Tiles"}</span><small>Select one to edit metadata</small></div>
      <TilesetTileBrowser
        sourceKey={JSON.stringify([document.id, document.revision, tileset.id, tileset.revision, effectiveSelectedTileId])}
        sourceKind={imageCollection ? "image-collection" : "atlas"}
        tileCount={tileCount}
        collectionTileIds={collectionTileIds}
        selectedTileId={effectiveSelectedTileId}
        onSelect={(tileId) => {
          setSelectedTileId(tileId);
          setSelectedCollisionIds([]);
        }}
      />
      <div className="tile-definition-editor">
        <div className="section-heading"><span>Tile {effectiveSelectedTileId}</span><small>{imageCollection && selectedSource ? `${selectedSource.rect.width} × ${selectedSource.rect.height}px source` : `${selectedTile.sourceX}, ${selectedTile.sourceY}`}</small></div>
        <label className="field"><span>Painting probability</span><ConfirmedNumberInput key={JSON.stringify([document.id, tileset.id, effectiveSelectedTileId, "probability"])} aria-label={`Tile ${effectiveSelectedTileId} painting probability`} min={0} step={0.05} pending={tilesetActionPending} value={selectedTile.probability} onCommit={(probability) => updateTile({ probability }, "Change tile probability")} /></label>
        <label className="field"><span>Random variant group</span><ConfirmedTextInput key={JSON.stringify([document.id, tileset.id, effectiveSelectedTileId, "variant"])} aria-label={`Tile ${effectiveSelectedTileId} random variant group`} maxLength={100} allowEmpty pending={tilesetActionPending} value={String(selectedTile.properties[TILE_VARIANT_GROUP_PROPERTY] ?? "")} placeholder="e.g. grass" onCommit={(group) => { const properties = { ...selectedTile.properties }; if (group) properties[TILE_VARIANT_GROUP_PROPERTY] = group; else delete properties[TILE_VARIANT_GROUP_PROPERTY]; return updateTile({ properties }, "Change random variant group"); }} /><small>{selectedVariantCandidates.length || 1} weighted tile variant{(selectedVariantCandidates.length || 1) === 1 ? "" : "s"} share this group.</small></label>
        <TileVariantPreview document={document} tileset={tileset} selectedTileId={effectiveSelectedTileId} group={selectedVariantGroup} candidates={selectedVariantCandidates} onSelect={(tileId) => { setSelectedTileId(tileId); setSelectedCollisionIds([]); }} />
        <TileAnimationEditor key={JSON.stringify([document.id, tileset.id, selectedTile.id])} document={document} tileset={tileset} tile={selectedTile} tileCount={tileCount} availableTileIds={collectionTileIds} pending={tilesetActionPending} onChange={(animation, label) => updateTile({ animation }, label)} />
        <ScopedCustomPropertyEditor
          key={JSON.stringify([document.id, tileset.id, effectiveSelectedTileId, "tile-properties"])}
          title="Custom properties"
          scopeLabel="Tile"
          pending={tilesetActionPending}
          properties={selectedTile.properties}
          onChange={(properties, action) => updateTile({ properties }, action === "set" ? "Set tile property" : "Delete tile property")}
        />
      </div>
      <>
      <div className="section-heading">
        <span>Wang terrain</span>
        <small>{tileset.wangSets.length}</small>
      </div>
      <WangTerrainSetList sets={tileset.wangSets} activeSetId={activeWangSet?.id} onSelect={setSelectedWangSetId} />
      <div className="tileset-actions">
        <button aria-disabled={tilesetActionPending} onClick={addTerrain}>+ Terrain</button>
        <button ref={addWangColorButton} aria-label={activeWangSet ? `Add Wang color to set ${activeWangSet.name}, ID ${activeWangSet.id}${activeWangSet.colors.length >= 255 ? "; 255-color limit reached" : ""}` : "Add Wang color; no terrain set selected"} aria-disabled={tilesetActionPending || !activeWangSet || activeWangSet.colors.length >= 255} onClick={(event) => { if (event?.defaultPrevented) return; if (!activeWangSet || activeWangSet.colors.length >= 255) return; addWangColor(); }}>+ Color</button>
        <button aria-label={activeWangSet ? `Delete Wang terrain set ${activeWangSet.name}, ID ${activeWangSet.id}` : "Delete Wang terrain; no set selected"} aria-disabled={!activeWangSet || tilesetActionPending} onClick={(event) => { if (event?.defaultPrevented) return; if (!activeWangSet || tilesetActionLifetime.current.pending) return; void replaceWang(deleteWangSet(tileset, activeWangSet.id), "Delete Wang terrain", () => setSelectedWangSetId(undefined)); }}>Delete terrain</button>
      </div>
      {activeWangSet && <WangTerrainSetEditor
        key={JSON.stringify([document.id, tileset.id, activeWangSet.id])}
        set={activeWangSet}
        onRename={(name) => updateWangSet({ ...activeWangSet, name }, "Rename Wang set")}
        onChangeType={(type) => updateWangSet({ ...activeWangSet, type }, "Change Wang set mode")}
        onChangeColor={updateWangColor}
        onDeleteColor={deleteWangColorAction}
        pending={tilesetActionPending}
      >
        <WangSignatureEditor
          tileId={effectiveSelectedTileId}
          wangId={activeTileWangId}
          colors={activeWangSet.colors}
          pending={tilesetActionPending}
          onChange={assignWangSlot}
        />
      </WangTerrainSetEditor>}
      </>
      <div className="section-heading"><span>Tile {effectiveSelectedTileId} collisions</span><small>{selectedTile.collisions.length}</small></div>
      <div className="tileset-actions"><select aria-label="Collision shape type" value={collisionType} ref={bindCollisionTypeField} onChange={(event) => { if (event?.defaultPrevented) return; if (!ownsCollisionTypeField(event.currentTarget)) return; setCollisionType(event.currentTarget.value as typeof collisionType); }}><option value="rectangle">Rectangle</option><option value="ellipse">Ellipse</option><option value="polygon">Polygon</option><option value="polyline">Polyline</option></select><button ref={addCollisionButton} aria-disabled={tilesetActionPending} onClick={addCollision}>+ Shape</button></div>
      <CollisionShapeManager
        key={JSON.stringify([document.id, tileset.id, selectedTile.id])}
        tileId={effectiveSelectedTileId}
        shapes={selectedTile.collisions}
        selectedIds={selectedCollisionIds}
        pending={tilesetActionPending}
        fallbackWidth={selectedSource?.rect.width ?? tileset.tileWidth}
        fallbackHeight={selectedSource?.rect.height ?? tileset.tileHeight}
        onSelect={setSelectedCollisionIds}
        onChange={(shapeId, patch, label) => updateTile({ collisions: selectedTile.collisions.map((entry) => entry.id === shapeId ? { ...entry, ...patch } : entry) }, label)}
        onInvalid={(message) => notify(message, "warning")}
        onDelete={deleteCollisionAction}
        onDeleteSelected={(shapeIds) => { const deleted = new Set(shapeIds); void updateTile({ collisions: selectedTile.collisions.filter((shape) => !deleted.has(shape.id)) }, shapeIds.length === 1 ? "Delete collision" : `Delete ${shapeIds.length} collisions`, () => setSelectedCollisionIds(selectedCollisionIds.filter((id) => !deleted.has(id)))); }}
      >
        <CollisionShapeEditor pending={tilesetActionPending} key={JSON.stringify([document.id, tileset.id, effectiveSelectedTileId])} sourceKey={JSON.stringify([document.id, document.revision, tileset.id, tileset.revision, effectiveSelectedTileId])} documentId={document.id} tilesetId={tileset.id} sprite={selectedSource?.sprite ?? (sourceSprite?.type === "sprite" ? sourceSprite : undefined)} palette={document.palette} sourceX={selectedSource?.rect.x ?? selectedTile.sourceX} sourceY={selectedSource?.rect.y ?? selectedTile.sourceY} width={selectedSource?.rect.width ?? tileset.tileWidth} height={selectedSource?.rect.height ?? tileset.tileHeight} shapes={selectedTile.collisions} selectedIds={selectedCollisionIds} onSelect={setSelectedCollisionIds} onError={(message) => notify(message, "warning")} onCommit={(shapes, label) => { const changed = new Map(shapes.map((shape) => [shape.id, shape])); return updateTile({ collisions: selectedTile.collisions.map((entry) => changed.get(entry.id) ?? entry) }, label); }} />
      </CollisionShapeManager>
      {selectedCollisions.length > 1 && <small className="collision-selection-note">Drag the highlighted shapes together, or select exactly one collision to edit its points and custom properties.</small>}
      {selectedCollision && (selectedCollision.type === "polygon" || selectedCollision.type === "polyline") && <CollisionPointEditor
        pending={tilesetActionPending}
        key={JSON.stringify([document.id, tileset.id, effectiveSelectedTileId, selectedCollision.id, "points"])}
        sourceKey={JSON.stringify([document.id, document.revision, tileset.id, tileset.revision, effectiveSelectedTileId, selectedCollision.id])}
        shape={selectedCollision}
        onChange={(shape, label) => updateTile({ collisions: selectedTile.collisions.map((entry) => entry.id === shape.id ? shape : entry) }, label)}
      />}
      {selectedCollision && <ScopedCustomPropertyEditor
        key={JSON.stringify([document.id, tileset.id, effectiveSelectedTileId, selectedCollision.id, "collision-properties"])}
        title="Collision properties"
        scopeLabel="Collision"
        pending={tilesetActionPending}
        className="collision-property-editor"
        properties={selectedCollision.properties}
        onChange={(properties, action) => updateTile({ collisions: selectedTile.collisions.map((entry) => entry.id === selectedCollision.id ? { ...entry, properties } : entry) }, action === "set" ? "Set collision property" : "Delete collision property")}
      />}
      <MapSetupDisclosure
        label="Tileset setup"
        idPrefix="tileset-setup"
        expanded={tilesetSetupExpanded}
        summary={`Drawing offset ${tileset.tileOffset.x}, ${tileset.tileOffset.y}${imageCollection ? "" : ` · ${tileset.objectAlignment} object anchor`}`}
        onExpandedChange={(expanded) => {
          const state = useEditorStore.getState();
          state.setWorkspaceLayoutPreferences({ ...state.workspaceLayoutPreferences, paletteCyclesExpanded: state.workspaceLayoutPreferences.paletteCyclesExpanded ?? true, tilesetSetupExpanded: expanded });
        }}
      >
      <div className="section-heading"><span>Drawing offset</span><small>map pixels</small></div>
      <div className="two-fields" aria-busy={drawingOffsetPending}>
        {(["x", "y"] as const).map((axis) => (
          <label className="field" key={axis}>
            <span>{axis.toUpperCase()} · {axis === "x" ? "right" : "down"} positive</span>
            <input
              key={`${tileset.id}:offset-${axis}`}
              aria-label={`Tileset drawing offset ${axis.toUpperCase()}`}
              type="number"
              min={-MAX_TILESET_DRAWING_OFFSET}
              max={MAX_TILESET_DRAWING_OFFSET}
              step={1}
              readOnly={drawingOffsetPending}
              value={currentDrawingOffsetDraft[axis]}
              ref={bindDrawingOffsetField(axis)}
              onChange={(event) => { if (event?.defaultPrevented) return; if (ownsDrawingOffsetField(axis, event.currentTarget)) setDrawingOffsetDraft({ ...getDrawingOffsetDraft(), [axis]: event.currentTarget.value }); }}
              onKeyDown={(event) => {
                if (event.defaultPrevented || event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.key !== "Enter" || !ownsDrawingOffsetField(axis, event.currentTarget)) return;
                event.preventDefault();
                event.stopPropagation();
                applyDrawingOffset();
              }}
            />
          </label>
        ))}
      </div>
      <div className="tileset-actions"><button aria-disabled={drawingOffsetDraftMatchesTileset || drawingOffsetDraftIsStale || drawingOffsetPending} onClick={(event) => { if (event?.defaultPrevented) return; if (drawingOffsetPendingRef.current || drawingOffsetDraftMatchesTileset || drawingOffsetDraftIsStale) return; void applyDrawingOffset(); }}>{drawingOffsetPending ? "Applying offset…" : "Apply drawing offset"}</button><button aria-disabled={!drawingOffsetDraft || drawingOffsetPending} onClick={(event) => { if (event?.defaultPrevented) return; if (drawingOffsetPendingRef.current || !drawingOffsetDraftRef.current) return; setDrawingOffsetDraft(undefined); }}>Reset offset</button></div>
      {drawingOffsetDraftIsStale && !drawingOffsetPending && <p className="fine-print" role="alert">The tileset changed. Your offset draft is retained; Reset offset loads the current values.</p>}
      <p className="fine-print">Moves this tileset’s tile-layer sprite artwork without moving map cells, grid geometry, or collision data.</p>
      {!imageCollection && <>
      <div className="section-heading"><span>Tile-object alignment</span><small>Tiled anchor</small></div>
      <label className="field tileset-object-alignment">
        <span>Object anchor</span>
        <select aria-label="Tileset tile-object alignment" value={tileset.objectAlignment} ref={bindAtlasSetupField('alignment')} onChange={(event) => { if (event?.defaultPrevented) return; if (ownsAtlasSetupField('alignment', event.currentTarget)) replace({ ...tileset, objectAlignment: event.currentTarget.value as TileObjectAlignment }, "Change tileset object alignment"); }}>
          {TILE_OBJECT_ALIGNMENT_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
        </select>
      </label>
      <p className="fine-print">Changes the shared render, hit, and culling anchor for every resolved tile object that uses this tileset. Unspecified follows Tiled’s map-orientation default.</p>
      <div className="section-heading">
        <span>Transformations</span>
      </div>
      <div className="toggle-grid">
        {(
          [
            ["hFlip", "Horizontal flip"],
            ["vFlip", "Vertical flip"],
            ["rotate", "90° rotation"],
          ] as const
        ).map(([key, label]) => (
          <label key={key}>
            <input
              type="checkbox"
              checked={tileset.transformations[key]}
              ref={bindAtlasSetupField('transform:' + key)}
              onChange={(event) => { if (event?.defaultPrevented) return;
                if (!ownsAtlasSetupField('transform:' + key, event.currentTarget)) return;
                replace(
                  {
                    ...tileset,
                    transformations: {
                      ...tileset.transformations,
                      [key]: event.currentTarget.checked,
                    },
                  },
                  "Change tile transformations",
                );
              }}
            />
            {label}
          </label>
        ))}
      </div>
      <p className="fine-print">
        Edit the source pixels directly on canvas. Terrain rules, probabilities,
        animation, drawing offset, properties, and collision data export through Tiled.
      </p>
      </>}
      </MapSetupDisclosure>
      {imageCollection && <p className="fine-print">Probability, ordered animation, typed properties, collision metadata, drawing offset, append, exact-ID source replacement, reviewed gap movement, and proven-unused exact-ID removal use guarded canonical transactions and supported Tiled export. Moving preserves the span while rewriting only proven direct references; removal never cascades, compacts IDs, rewrites GIDs, or deletes a source sprite.</p>}
      {imageCollection && sourceOpening && <ImageCollectionSourceDialog
        opening={sourceOpening}
        currentDocument={document}
        currentTilesetId={tileset.id}
        onSubmit={sourceOpening.mode === "replace" ? replaceSource : sourceOpening.mode === "remove" ? removeSource : appendSource}
        onClose={() => setSourceOpening(undefined)}
      />}
      {imageCollection && tileMoveOpening && <ImageCollectionTileMoveDialog
        opening={tileMoveOpening}
        currentDocument={document}
        currentTilesetId={tileset.id}
        onReview={reviewTileMove}
        onSubmit={applyTileMove}
        onClose={() => setTileMoveOpening(undefined)}
      />}
    </div>
  );
}

function framePaletteAlphaTarget(document: PixelDocument, animation: ReturnType<typeof useEditorStore.getState>["canvasAnimation"], index: number) {
  if (!animation?.activeFrameId) return undefined;
  const asset = document.pixelAssets[document.activeAssetId];
  const sprite = asset?.type === "sprite" ? asset : asset?.type === "tileset" && asset.spriteAssetId ? document.pixelAssets[asset.spriteAssetId] : undefined;
  if (sprite?.type !== "sprite" || animation.activeAssetId !== sprite.id || !sprite.frameIds.includes(animation.activeFrameId)) return undefined;
  const frameId = animation.activeFrameId, palette = sprite.paletteOverrides[frameId];
  if (!palette || !Number.isInteger(index) || index < 0 || index >= palette.length) return undefined;
  return { sprite, frameId, frameName: sprite.frames[frameId].name, palette, index, entry: palette[index] };
}

function FramePaletteAlphaControl({ document, target, pending, playing, onCommit, sectionRef }: {
  document: PixelDocument;
  target: ReturnType<typeof framePaletteAlphaTarget>;
  pending: boolean;
  playing: boolean;
  onCommit: FieldCommit<number>;
  sectionRef: RefObject<HTMLElement | null>;
}) {
  const fallbackRef = useRef<HTMLButtonElement | null>(null);
  useLayoutEffect(() => { fallbackRef.current = sectionRef.current?.querySelector<HTMLButtonElement>(target ? `button[data-palette-index="${target.index}"]` : 'button[data-palette-index][tabindex="0"]') ?? null; });
  const focus = useRetiredInputFocus(JSON.stringify([document.id, document.activeAssetId]), fallbackRef);
  if (!target) return null;
  return <div className="palette-editor-row" role="group" aria-label={`Frame palette for ${target.frameName}`}>
    <label className="palette-alpha-field">
      <span>Frame alpha (0–255)</span>
      <PaletteAlphaInput
        key={JSON.stringify([document.id, target.sprite.id, target.frameId, target.entry.id, target.index])}
        label={`Edit frame ${target.frameName} alpha for index ${target.index}, ${target.entry.name}`}
        title={target.index === 0 ? "Transparent index 0 always has alpha 0" : playing ? "Pause playback to edit frame alpha" : "Alpha for this frame only, from 0 (transparent) to 255 (opaque)"}
        value={paletteAlphaByte(target.entry.color, target.index)}
        disabled={target.index === 0 || playing}
        pending={pending}
        onCommit={onCommit}
        onFocusSource={(_source, event) => focus.onFocus(event)}
        onBlurSource={(_source, event) => focus.onBlur(event)}
      />
    </label>
    <small>{target.frameName} · Index {target.index} · {target.entry.name}</small>
  </div>;
}

function PalettePanel({ document }: { document: PixelDocument }) {
  const paletteCyclesExpanded = useEditorStore((state) => state.workspaceLayoutPreferences.paletteCyclesExpanded ?? true);
  const paletteCycleListRef = useRef<HTMLDivElement | null>(null);
  const paletteCycleSearchRef = useRef<MenuTypeaheadState>({ query: "", at: 0 });
  const paletteCycleKeyboardOwnerRef = useRef<{ document: PixelDocument; expanded: boolean } | undefined>(undefined);
  useLayoutEffect(() => {
    const current = { document, expanded: paletteCyclesExpanded };
    paletteCycleKeyboardOwnerRef.current = current;
    paletteCycleSearchRef.current = { query: "", at: 0 };
    return () => { if (paletteCycleKeyboardOwnerRef.current === current) { paletteCycleKeyboardOwnerRef.current = undefined; paletteCycleSearchRef.current = { query: "", at: 0 }; } };
  }, [document, paletteCyclesExpanded]);
  const storedIndex = useEditorStore((state) => state.pixelIndex);
  const index = paletteSelectionIndex(storedIndex, document.palette.length);
  const canvasAnimation = useEditorStore((state) => state.canvasAnimation);
  const frameAlphaTarget = framePaletteAlphaTarget(document, canvasAnimation, index);
  const paletteSectionRef = useRef<HTMLElement | null>(null);
  const setIndex = useEditorStore((state) => state.setPixelIndex);
  const setColor = useEditorStore((state) => state.setColor);
  const applyTransaction = useEditorStore((state) => state.apply);
  const apply = (label: string, operations: CanvasOperation[]) => applyTransaction(label, operations, document.id, document.revision);
  const notify = useEditorStore((state) => state.notify);
  const [cycleDraft, setCycleDraft, cycleDraftRef] = usePointerState<PaletteCycleDraft | undefined>(undefined);
  const cycleNameSourceRef = useRef<{ source: HTMLInputElement; lease: object } | undefined>(undefined);
  const cycleFromSourceRef = useRef<{ source: HTMLInputElement; lease: object } | undefined>(undefined);
  const cycleToSourceRef = useRef<{ source: HTMLInputElement; lease: object } | undefined>(undefined);
  const cycleDirectionSourceRef = useRef<{ source: HTMLSelectElement; lease: object } | undefined>(undefined);
  const cycleStepSourceRef = useRef<{ source: HTMLInputElement; lease: object } | undefined>(undefined);
  const cycleFieldLease = {};
  const cycleSourceRef = useRef<(PaletteCycleEditSource & { id: string; pending: boolean }) | undefined>(undefined);
  const cycleOpeningId = cycleSourceRef.current?.id;
  const paletteMountedRef = useRef(true);
  type ConversionFieldSource = HTMLInputElement | HTMLSelectElement;
  const conversionFieldSourcesRef = useRef<Record<string, { source: ConversionFieldSource; lease: object } | undefined>>({});
  const conversionFieldLease = {};
  const bindConversionField = (key: string) => (source: ConversionFieldSource | null) => { if (source) conversionFieldSourcesRef.current[key] = { source, lease: conversionFieldLease }; else if (conversionFieldSourcesRef.current[key]?.lease === conversionFieldLease) conversionFieldSourcesRef.current[key] = undefined; };
  const ownsConversionField = (key: string, source: ConversionFieldSource) => paletteMountedRef.current && source.isConnected && !source.disabled && conversionFieldSourcesRef.current[key]?.source === source && conversionFieldSourcesRef.current[key]?.lease === conversionFieldLease;
  const paletteSelectionScopeRef = useRef(new AbortController());
  const addPaletteCycleButtonRef = useRef<HTMLButtonElement | null>(null);
  const preparePaletteCycleDeletionFocus = usePaletteCycleDeletionFocus(document, addPaletteCycleButtonRef, paletteSelectionScopeRef);
  const cycleEditorIsCurrent = () => paletteMountedRef.current && Boolean(cycleOpeningId) && cycleSourceRef.current?.id === cycleOpeningId
    && useEditorStore.getState().snapshot?.activeDocument?.id === document.id;
  const applyPaletteSelection = (label: string, operations: CanvasOperation[], onConfirmed: () => void) => applyPaletteSelectionEdit({ getState: useEditorStore.getState, subscribe: useEditorStore.subscribe, isCurrent: () => paletteMountedRef.current, signal: paletteSelectionScopeRef.current.signal }, document, storedIndex, label, operations, onConfirmed);
  const [paletteActionPending, setPaletteActionPending, paletteActionPendingRef] = usePointerState(false);
  const [cyclePending, setCyclePending] = useState(false);
  const [cycleActionError, setCycleActionError] = useState<string>();
  const navigatePaletteCycle = (event: React.KeyboardEvent<HTMLButtonElement>, cycleId: string) => {
    if (event.shiftKey && ["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) return;
    const owner = paletteCycleKeyboardOwnerRef.current, source = event.currentTarget, list = paletteCycleListRef.current, dom = source.ownerDocument;
    const state = useEditorStore.getState(), live = state.snapshot?.activeDocument;
    if (owner?.document !== document || !owner.expanded || !paletteMountedRef.current || paletteSelectionScopeRef.current.signal.aborted
      || state.workspaceLayoutPreferences.paletteCyclesExpanded === false || live?.kind !== "pixel" || live.id !== document.id || live.revision !== document.revision || live.paletteCycles !== document.paletteCycles
      || !list?.isConnected || list.ownerDocument !== dom || list.closest('[hidden]') || !source.isConnected || source.disabled || event.target !== source || !dom.hasFocus() || dom.activeElement !== source
      || event.defaultPrevented || event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
    const index = document.paletteCycles.findIndex((cycle) => cycle.id === cycleId), buttons = list.querySelectorAll<HTMLButtonElement>('.palette-cycle-main');
    if (index < 0 || buttons.length !== document.paletteCycles.length || buttons[index] !== source || source.dataset.paletteCycleId !== cycleId) return;
    const match = menuTypeahead(event.key, index, document.paletteCycles.map(cycle => cycle.name), paletteCycleSearchRef.current, event.timeStamp);
    const next = match ? match.index : event.shiftKey ? undefined : menuFocusIndex(event.key, index, buttons.length);
    if (!match && next === undefined) { paletteCycleSearchRef.current = { query: "", at: 0 }; return; }
    const target = next === undefined ? undefined : buttons[next];
    if (next !== undefined && (!target?.isConnected || target.disabled || target.ownerDocument !== dom || target.dataset.paletteCycleId !== document.paletteCycles[next].id)) return;
    paletteCycleSearchRef.current = match?.state ?? { query: "", at: 0 };
    event.preventDefault(); event.stopPropagation();
    if (target && next !== index) { target.focus({ preventScroll: true }); target.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }
  };
  useEffect(() => {
    paletteMountedRef.current = true;
    if (paletteSelectionScopeRef.current.signal.aborted) paletteSelectionScopeRef.current = new AbortController();
    return () => { paletteMountedRef.current = false; paletteSelectionScopeRef.current.abort(); cycleSourceRef.current = undefined; paletteAwaitingRevisionRef.current = undefined; paletteActionPendingRef.current = false; };
  }, [paletteActionPendingRef]);
  const openCycle = (draft: PaletteCycle, original?: PaletteCycle) => {
    if (!paletteMountedRef.current || cycleSourceRef.current) return;
    const live = useEditorStore.getState().snapshot?.activeDocument;
    if (live?.kind !== "pixel" || live.id !== document.id) return;
    cycleSourceRef.current = { id: createId("cycle-editor"), pending: false, original: original && structuredClone(original), paletteEntryIds: document.palette.map((entry) => entry.id) };
    setCycleDraft(createPaletteCycleDraft(draft));
    setCyclePending(false);
    setCycleActionError(undefined);
  };
  const closeCycle = (event?: React.MouseEvent<HTMLButtonElement>) => {
    if (event?.defaultPrevented) return;
    if (!cycleEditorIsCurrent()) return;
    cycleSourceRef.current = undefined;
    setCycleDraft(undefined);
    setCyclePending(false);
    setCycleActionError(undefined);
  };
  const updateCycleDraft = (patch: Partial<PaletteCycleDraft>) => {
    if (!cycleEditorIsCurrent() || !cycleSourceRef.current || cycleSourceRef.current.pending || !cycleDraftRef.current) return;
    setCycleDraft({ ...cycleDraftRef.current, ...patch });
    setCycleActionError(undefined);
  };
  const [paletteImportMode, setPaletteImportMode, paletteImportModeRef] = usePointerState<PaletteImportMode>("replace-slots");
  const paletteFilePendingRef = useRef(false);
  const [paletteFilePending, setPaletteFilePending] = useState(false);
  const paletteFileIsCurrent = () => paletteMountedRef.current && useEditorStore.getState().snapshot?.activeDocument?.id === document.id;
  const choosePaletteImportMode = (mode: PaletteImportMode) => {
    if (paletteFileIsCurrent() && !paletteFilePendingRef.current) setPaletteImportMode(mode);
  };
  const runPaletteFileAction = async (action: "import" | "export", run: () => Promise<void>) => {
    if (!paletteFileIsCurrent() || paletteFilePendingRef.current) return;
    paletteFilePendingRef.current = true;
    setPaletteFilePending(true);
    try { await run(); }
    catch {
      if (paletteFileIsCurrent()) notify(action === "import" ? "Palette import could not be confirmed. Check the palette before trying again." : "Palette export could not be confirmed. Check the destination file before trying again.", "warning");
    } finally {
      paletteFilePendingRef.current = false;
      if (paletteMountedRef.current) setPaletteFilePending(false);
    }
  };
  const [replacementIndex, setReplacementIndex] = useState(0);
  const paletteDocumentRef = useRef(document);
  const paletteAwaitingRevisionRef = useRef<number | undefined>(undefined);
  useLayoutEffect(() => {
    paletteDocumentRef.current = document;
    if (paletteAwaitingRevisionRef.current !== undefined && document.revision !== paletteAwaitingRevisionRef.current) {
      paletteAwaitingRevisionRef.current = undefined;
      setPaletteActionPending(false);
    }
  }, [document, setPaletteActionPending]);
  const selectedUsage = useMemo(() => countPaletteIndexUsage(document, index, PALETTE_USAGE_REVIEW_LIMIT), [document, index]);
  const customOverride = index > 0 && Object.values(document.pixelAssets).some((asset) => asset.type === "sprite" && Object.values(asset.paletteOverrides).some((override) => override[index] && JSON.stringify(override[index]) !== JSON.stringify(document.palette[index])));
  const updateSelectedColor = async (color: string, alpha?: number) => {
    const state = useEditorStore.getState(), live = state.snapshot?.activeDocument;
    if (!paletteMountedRef.current || paletteActionPendingRef.current || paletteDocumentRef.current !== document || live?.kind !== "pixel" || live.id !== document.id || live.revision !== document.revision || !Object.is(state.pixelIndex, storedIndex)) return false;
    const nextColor = alpha === undefined ? paletteColorWithRgb(document.palette[index].color, color, index) : paletteColorWithAlpha(document.palette[index].color, alpha, index);
    if (nextColor.toLowerCase() === document.palette[index].color.toLowerCase()) return true;
    const palette = structuredClone(document.palette);
    palette[index] = { ...palette[index], color: nextColor };
    const signal = paletteSelectionScopeRef.current.signal;
    let awaitingSource = false;
    setPaletteActionPending(true);
    try {
      const committed = await applyPaletteSelection(alpha === undefined ? "Update palette color" : "Update palette alpha", [
        { kind: "pixel.palette.replace", palette },
      ], () => setColor(nextColor));
      if (committed && paletteMountedRef.current && !signal.aborted && paletteDocumentRef.current.revision === document.revision) {
        paletteAwaitingRevisionRef.current = document.revision;
        awaitingSource = true;
      }
      return committed;
    } finally {
      if (!awaitingSource) {
        paletteActionPendingRef.current = false;
        if (paletteMountedRef.current && !signal.aborted) setPaletteActionPending(false);
      }
    }
  };
  const updateSelectedAlpha = async (alpha: number) => {
    if (index === 0 || !Number.isInteger(alpha) || alpha < 0 || alpha > 255) return false;
    const color = document.palette[index].color;
    if (paletteColorWithAlpha(color, alpha, index).toLowerCase() === color.toLowerCase()) return updateSelectedColor(color.slice(0, 7), alpha);
    const signal = paletteSelectionScopeRef.current.signal;
    let dispose = () => {};
    const publication = new Promise<boolean>((resolve) => {
      const inspect = () => {
        const live = useEditorStore.getState().snapshot?.activeDocument;
        if (signal.aborted || !paletteMountedRef.current || live?.kind !== "pixel" || live.id !== document.id) resolve(false);
        else if (live.revision > document.revision) resolve(true);
      };
      const unsubscribe = useEditorStore.subscribe(inspect);
      signal.addEventListener("abort", inspect, { once: true });
      dispose = () => { unsubscribe(); signal.removeEventListener("abort", inspect); };
      inspect();
    });
    try {
      const committed = await updateSelectedColor(color.slice(0, 7), alpha);
      if (!committed || signal.aborted || !paletteMountedRef.current) return false;
      return await publication;
    } finally { dispose(); }
  };
  const updateSelectedFrameAlpha = async (alpha: number) => {
    const state = useEditorStore.getState(), live = state.snapshot?.activeDocument;
    if (!paletteMountedRef.current || paletteActionPendingRef.current || paletteFilePendingRef.current || paletteDocumentRef.current !== document || live?.kind !== "pixel" || live.id !== document.id || live.revision !== document.revision || live.activeAssetId !== document.activeAssetId || !Object.is(state.pixelIndex, storedIndex) || state.canvasAnimation?.playing || index === 0 || !Number.isInteger(alpha) || alpha < 0 || alpha > 255 || !frameAlphaTarget) return false;
    const target = frameAlphaTarget, current = framePaletteAlphaTarget(live, state.canvasAnimation, index);
    if (!current || current.sprite.id !== target.sprite.id || current.sprite.revision !== target.sprite.revision || current.frameId !== target.frameId || current.entry.id !== target.entry.id || JSON.stringify(current.palette) !== JSON.stringify(target.palette)) return false;
    const nextColor = paletteColorWithAlpha(target.entry.color, alpha, index);
    if (nextColor.toLowerCase() === target.entry.color.toLowerCase()) return true;
    const palette = structuredClone(target.palette);
    palette[index] = { ...palette[index], color: nextColor };
    const signal = paletteSelectionScopeRef.current.signal;
    let awaitingSource = false, confirmed = false;
    setPaletteActionPending(true);
    try {
      const committed = await applyPaletteSelectionEdit({
        getState: useEditorStore.getState, subscribe: useEditorStore.subscribe, signal,
        isCurrent: () => paletteMountedRef.current && useEditorStore.getState().canvasAnimation?.activeAssetId === target.sprite.id && !useEditorStore.getState().canvasAnimation?.playing,
      }, document, storedIndex, "Update frame palette alpha", [
        { kind: "pixel.frame.palette.replace", spriteId: target.sprite.id, frameId: target.frameId, paletteOverride: palette, expectedRevision: target.sprite.revision },
      ], () => {
        const published = useEditorStore.getState(), adopted = published.snapshot?.activeDocument;
        const actual = adopted?.kind === "pixel" && framePaletteAlphaTarget(adopted, published.canvasAnimation, index);
        if (!actual || actual.sprite.id !== target.sprite.id || actual.frameId !== target.frameId || actual.entry.id !== target.entry.id || JSON.stringify(actual.palette) !== JSON.stringify(palette)) return;
        confirmed = true;
        setColor(nextColor);
      });
      if (committed && paletteMountedRef.current && !signal.aborted && paletteDocumentRef.current.revision === document.revision) {
        paletteAwaitingRevisionRef.current = document.revision;
        awaitingSource = true;
      }
      return committed && confirmed && paletteMountedRef.current && !signal.aborted;
    } finally {
      if (!awaitingSource) {
        paletteActionPendingRef.current = false;
        if (paletteMountedRef.current && !signal.aborted) setPaletteActionPending(false);
      }
    }
  };
  const updateConversionDefaults = async (label: string, patch: Partial<PixelDocument["conversionDefaults"]>) => {
    const live = useEditorStore.getState().snapshot?.activeDocument;
    if (!paletteMountedRef.current || paletteActionPendingRef.current || paletteDocumentRef.current !== document || live?.kind !== "pixel" || live.id !== document.id || live.revision !== document.revision) return;
    if (Object.entries(patch).every(([key, value]) => Object.is(document.conversionDefaults[key as keyof PixelDocument["conversionDefaults"]], value))) return;
    const signal = paletteSelectionScopeRef.current.signal;
    let awaitingSource = false;
    setPaletteActionPending(true);
    try {
      const committed = await apply(label, [{ kind: "pixel.conversion.replace", conversionDefaults: { ...document.conversionDefaults, ...patch } }]);
      if (committed && paletteMountedRef.current && !signal.aborted && paletteDocumentRef.current.revision === document.revision) {
        paletteAwaitingRevisionRef.current = document.revision;
        awaitingSource = true;
      }
    } catch {
      if (paletteMountedRef.current && !signal.aborted) notify("Conversion settings could not be confirmed. Check the settings before trying again.", "warning");
    } finally {
      if (!awaitingSource) {
        paletteActionPendingRef.current = false;
        if (paletteMountedRef.current && !signal.aborted) setPaletteActionPending(false);
      }
    }
  };
  const openNewCycle = (event?: React.MouseEvent<HTMLButtonElement>) => {
    if (event?.defaultPrevented) return;
    const fromIndex = Math.max(1, Math.min(index || 1, Math.max(1, document.palette.length - 2)));
    openCycle({ id: createId("cycle"), name: "Cycle " + (document.paletteCycles.length + 1), fromIndex, toIndex: Math.min(document.palette.length - 1, fromIndex + 1), direction: "forward", stepMs: 180 });
  };
  const deletePaletteCycle = async (cycleId: string, button?: HTMLButtonElement) => {
    const live = useEditorStore.getState().snapshot?.activeDocument;
    if (!paletteMountedRef.current || paletteActionPendingRef.current || paletteDocumentRef.current !== document || live?.kind !== "pixel" || live.id !== document.id || live.revision !== document.revision || !document.paletteCycles.some((cycle) => cycle.id === cycleId)) return;
    const signal = paletteSelectionScopeRef.current.signal;
    const restoreFocus = preparePaletteCycleDeletionFocus(cycleId, button);
    let awaitingSource = false;
    setPaletteActionPending(true);
    try {
      const committed = await apply("Delete palette cycle", [{ kind: "pixel.palette-cycles.replace", cycles: document.paletteCycles.filter((cycle) => cycle.id !== cycleId) }]);
      if (committed) restoreFocus?.();
      if (committed && paletteMountedRef.current && !signal.aborted && paletteDocumentRef.current.revision === document.revision) {
        paletteAwaitingRevisionRef.current = document.revision;
        awaitingSource = true;
      }
    } catch {
      if (paletteMountedRef.current && !signal.aborted) notify("Cycle deletion could not be confirmed. Check the palette cycles before trying again.", "warning");
    } finally {
      restoreFocus?.dispose();
      if (!awaitingSource) {
        paletteActionPendingRef.current = false;
        if (paletteMountedRef.current && !signal.aborted) setPaletteActionPending(false);
      }
    }
  };
  const saveCycle = async () => {
    const source = cycleSourceRef.current;
    const draft = cycleDraftRef.current;
    if (!cycleEditorIsCurrent() || paletteActionPendingRef.current || !source || source.pending || !draft) return;
    const live = useEditorStore.getState().snapshot?.activeDocument;
    if (live?.kind !== "pixel" || live.id !== document.id) return;
    const review = reviewPaletteCycleDraft(draft, live.palette.length);
    if (!review.cycle) { setCycleActionError(review.error); return; }
    let operations: CanvasOperation[];
    try { operations = planPaletteCycleEdit(live, source, review.cycle); }
    catch (error) { setCycleActionError(error instanceof Error ? error.message : "The cycle changed. Reopen it before saving."); return; }
    if (!operations.length) { closeCycle(); return; }
    const signal = paletteSelectionScopeRef.current.signal;
    let awaitingSource = false;
    setPaletteActionPending(true);
    source.pending = true;
    setCyclePending(true);
    setCycleActionError(undefined);
    try {
      const committed = await applyTransaction(source.original ? "Edit palette cycle" : "Add palette cycle", operations, live.id, live.revision);
      if (committed && paletteMountedRef.current && !signal.aborted && paletteDocumentRef.current.revision <= live.revision) {
        paletteAwaitingRevisionRef.current = live.revision;
        awaitingSource = true;
      }
      if (cycleEditorIsCurrent() && cycleSourceRef.current === source) {
        if (committed) closeCycle();
        else setCycleActionError("The cycle was not applied. Your draft is retained; review it before trying again.");
      }
    } catch {
      if (cycleEditorIsCurrent() && cycleSourceRef.current === source) setCycleActionError("Cycle saving could not be confirmed. Check the palette cycles before trying again.");
    } finally {
      source.pending = false;
      if (paletteMountedRef.current && cycleSourceRef.current === source) setCyclePending(false);
      if (!awaitingSource) {
        paletteActionPendingRef.current = false;
        if (paletteMountedRef.current && !signal.aborted) setPaletteActionPending(false);
      }
    }
  };
  const addPaletteEntry = async () => {
    const live = useEditorStore.getState().snapshot?.activeDocument;
    if (!paletteMountedRef.current || paletteActionPendingRef.current || document.palette.length >= 256 || paletteDocumentRef.current !== document || live?.kind !== "pixel" || live.id !== document.id || live.revision !== document.revision) return;
    const signal = paletteSelectionScopeRef.current.signal;
    let awaitingSource = false;
    setPaletteActionPending(true);
    try {
      const committed = await apply("Add palette color", [{
        kind: "pixel.palette.replace",
        palette: [...document.palette, { id: createId("color"), name: `Color ${document.palette.length}`, color: "#ff6b7a" }],
      }]);
      if (committed && paletteMountedRef.current && !signal.aborted && paletteDocumentRef.current.revision === document.revision) {
        paletteAwaitingRevisionRef.current = document.revision;
        awaitingSource = true;
      }
    } catch {
      if (paletteMountedRef.current && !signal.aborted) notify("Palette addition could not be confirmed. Check the palette before trying again.", "warning");
    } finally {
      if (!awaitingSource) {
        paletteActionPendingRef.current = false;
        if (paletteMountedRef.current && !signal.aborted) setPaletteActionPending(false);
      }
    }
  };
  const movePaletteEntry = async (direction: -1 | 1) => {
    const live = useEditorStore.getState().snapshot?.activeDocument;
    if (!paletteMountedRef.current || paletteActionPendingRef.current || paletteDocumentRef.current !== document || live?.kind !== "pixel" || live.id !== document.id || live.revision !== document.revision) return;
    const target = index + direction; if (index <= 0 || target <= 0 || target >= document.palette.length) return;
    const entryIds = document.palette.map((entry) => entry.id); [entryIds[index], entryIds[target]] = [entryIds[target], entryIds[index]];
    const signal = paletteSelectionScopeRef.current.signal;
    let awaitingSource = false;
    setPaletteActionPending(true);
    try {
      const committed = await applyPaletteSelection("Reorder palette color", [{ kind: "pixel.palette.reorder", entryIds, expectedRevision: document.revision }], () => setIndex(target));
      if (committed && paletteMountedRef.current && !signal.aborted && paletteDocumentRef.current.revision === document.revision) {
        paletteAwaitingRevisionRef.current = document.revision;
        awaitingSource = true;
      }
    } finally {
      if (!awaitingSource) {
        paletteActionPendingRef.current = false;
        if (paletteMountedRef.current && !signal.aborted) setPaletteActionPending(false);
      }
    }
  };
  const deletePaletteEntry = async () => {
    const live = useEditorStore.getState().snapshot?.activeDocument;
    if (!paletteMountedRef.current || paletteActionPendingRef.current || paletteDocumentRef.current !== document || live?.kind !== "pixel" || live.id !== document.id || live.revision !== document.revision || index <= 0 || selectedUsage || customOverride) return;
    const entryIds = document.palette.map((entry) => entry.id); const [removedId] = entryIds.splice(index, 1); entryIds.push(removedId);
    const reordered = entryIds.map((id) => document.palette.find((entry) => entry.id === id)!); const oldToNew = new Map(document.palette.map((entry, oldIndex) => [oldIndex, entryIds.indexOf(entry.id)]));
    const cycles = document.paletteCycles.flatMap((cycle) => { const members = Array.from({ length: cycle.toIndex - cycle.fromIndex + 1 }, (_, offset) => cycle.fromIndex + offset).filter((member) => member !== index).map((member) => oldToNew.get(member)!).filter((member) => member < reordered.length - 1); return members.length ? [{ ...cycle, fromIndex: Math.min(...members), toIndex: Math.max(...members) }] : []; });
    const signal = paletteSelectionScopeRef.current.signal;
    let awaitingSource = false;
    setPaletteActionPending(true);
    try {
      const committed = await applyPaletteSelection("Delete unused palette color", [{ kind: "pixel.palette.reorder", entryIds, expectedRevision: document.revision }, { kind: "pixel.palette-cycles.replace", cycles }, { kind: "pixel.palette.replace", palette: reordered.slice(0, -1) }], () => setIndex(Math.min(index, reordered.length - 2)));
      if (committed && paletteMountedRef.current && !signal.aborted && paletteDocumentRef.current.revision === document.revision) {
        paletteAwaitingRevisionRef.current = document.revision;
        awaitingSource = true;
      }
    } finally {
      if (!awaitingSource) {
        paletteActionPendingRef.current = false;
        if (paletteMountedRef.current && !signal.aborted) setPaletteActionPending(false);
      }
    }
  };
  const chooseReplacementIndex = (value: number) => {
    const state = useEditorStore.getState(), live = state.snapshot?.activeDocument;
    if (!paletteMountedRef.current || paletteActionPendingRef.current || paletteDocumentRef.current !== document || live?.kind !== "pixel" || live.id !== document.id || live.revision !== document.revision || !Object.is(state.pixelIndex, storedIndex) || index <= 0 || !Number.isInteger(value) || value < 0 || value >= document.palette.length || value === index) return;
    setReplacementIndex(value);
  };
  const replaceAndDeletePaletteEntry = async () => {
    const live = useEditorStore.getState().snapshot?.activeDocument;
    if (!paletteMountedRef.current || paletteActionPendingRef.current || paletteDocumentRef.current !== document || live?.kind !== "pixel" || live.id !== document.id || live.revision !== document.revision || index <= 0) return;
    const signal = paletteSelectionScopeRef.current.signal;
    let awaitingSource = false;
    setPaletteActionPending(true);
    try {
      const target = replacementIndex === index || replacementIndex >= document.palette.length ? 0 : replacementIndex;
      const committed = await applyPaletteSelection("Replace and delete palette color", replaceAndDeletePaletteIndexOperations(document, index, target), () => {
        const nextTarget = target > index ? target - 1 : target;
        setIndex(Math.min(nextTarget, document.palette.length - 2));
        setReplacementIndex(0);
      });
      if (committed && paletteMountedRef.current && !signal.aborted && paletteDocumentRef.current.revision === document.revision) {
        paletteAwaitingRevisionRef.current = document.revision;
        awaitingSource = true;
      }
    } catch (error) {
      if (paletteMountedRef.current && !signal.aborted) notify(error instanceof Error ? error.message : String(error), "error");
    } finally {
      if (!awaitingSource) {
        paletteActionPendingRef.current = false;
        if (paletteMountedRef.current && !signal.aborted) setPaletteActionPending(false);
      }
    }
  };
  const importPalette = () => {
    const live = useEditorStore.getState().snapshot?.activeDocument;
    if (!paletteMountedRef.current || paletteActionPendingRef.current || paletteDocumentRef.current !== document || live?.kind !== "pixel" || live.id !== document.id || live.revision !== document.revision) return;
    return runPaletteFileAction("import", async () => {
      const mode = paletteImportModeRef.current;
      const result = await window.aidraw.importPalette(document.id, mode);
      if (!result.imported || !paletteFileIsCurrent()) return;
      const summary = mode === "append-unique"
        ? `Added ${result.added} color${result.added === 1 ? "" : "s"}${result.skipped ? `; skipped ${result.skipped}` : ""}.`
        : `Updated ${result.updated} palette slot${result.updated === 1 ? "" : "s"}${result.added ? ` and added ${result.added}` : ""}.`;
      notify(`${summary}${result.warnings.length ? ` ${result.warnings.join(" ")}` : ""}`, result.warnings.length ? "warning" : "success");
    });
  };
  const exportPalette = (format: "json" | "gpl") => runPaletteFileAction("export", async () => {
    const result = await window.aidraw.exportPalette(document.id, format);
    if (result.exported && paletteFileIsCurrent()) notify(`Exported palette to ${result.filePath}.${result.warnings.length ? ` ${result.warnings.join(" ")}` : ""}`, result.warnings.length ? "warning" : "success");
  });
  const cycleReview = cycleDraft && reviewPaletteCycleDraft(cycleDraft, document.palette.length);
  const cycleError = cycleReview?.error;
  return (
    <>
    <section ref={paletteSectionRef} className="palette-section">
      <div className="section-heading">
        <span>Indexed palette</span>
        <small>{document.palette.length}/256</small>
      </div>
      <PaletteControls
        palette={document.palette}
        selectedIndex={index}
        importMode={paletteImportMode}
        filePending={paletteFilePending}
        actionPending={paletteActionPending}
        replacementIndex={replacementIndex}
        selectedUsage={selectedUsage}
        hasCustomOverride={customOverride}
        onImportModeChange={choosePaletteImportMode}
        onImport={() => void importPalette()}
        onExportJson={() => void exportPalette("json")}
        onExportGpl={() => void exportPalette("gpl")}
        onSelect={(entryIndex, color) => {
          setIndex(entryIndex);
          setColor(color.slice(0, 7));
        }}
        onColorChange={(color) => void updateSelectedColor(color)}
        onAlphaChange={updateSelectedAlpha}
        onPrevious={() => setIndex(index - 1)}
        onNext={() => setIndex(index + 1)}
        onMoveEarlier={() => void movePaletteEntry(-1)}
        onMoveLater={() => void movePaletteEntry(1)}
        onAdd={() => void addPaletteEntry()}
        onDeleteUnused={() => void deletePaletteEntry()}
        onReplacementChange={chooseReplacementIndex}
        onReplaceAndDelete={() => void replaceAndDeletePaletteEntry()}
      />
      <FramePaletteAlphaControl
        document={document}
        target={frameAlphaTarget}
        pending={paletteActionPending || paletteFilePending}
        playing={Boolean(canvasAnimation?.playing)}
        onCommit={updateSelectedFrameAlpha}
        sectionRef={paletteSectionRef}
      />
      <MapSetupDisclosure
        label="Named color cycles"
        idPrefix="palette-named-color-cycles"
        expanded={paletteCyclesExpanded}
        summary={`${document.paletteCycles.length} named color cycle${document.paletteCycles.length === 1 ? "" : "s"}`}
        onExpandedChange={(expanded) => {
          const state = useEditorStore.getState();
          state.setWorkspaceLayoutPreferences({ ...state.workspaceLayoutPreferences, paletteCyclesExpanded: expanded });
        }}
      ><div className="palette-cycle-editor">
        <div className="section-heading"><span>Cycle actions</span><button ref={addPaletteCycleButtonRef} disabled={document.palette.length < 3} onClick={openNewCycle}>+ Cycle</button></div>
        {document.paletteCycles.length > 0 && <small className="palette-cycle-keyboard-note">Up/Down and Home/End browse cycles; type a cycle name to find it. Enter/Space edits. Tab reaches Delete.</small>}
        {document.paletteCycles.length === 0 ? <small>No ranges yet. Cycling preview currently rotates every non-transparent color.</small> : <div className="palette-cycle-list" ref={paletteCycleListRef} role="group" aria-label="Named color cycles" aria-description="Up/Down and Home/End browse cycles; type a cycle name to find it. Enter/Space edits. Tab reaches Delete." onBlur={(event) => { if (paletteCycleKeyboardOwnerRef.current?.document === document && paletteCycleKeyboardOwnerRef.current.expanded && event.currentTarget === paletteCycleListRef.current && event.currentTarget.isConnected && !event.currentTarget.contains(event.relatedTarget)) paletteCycleSearchRef.current = { query: "", at: 0 }; }}>{document.paletteCycles.map((cycle) => <div className="palette-cycle-row" key={cycle.id}><button className="palette-cycle-main" data-palette-cycle-id={cycle.id} aria-keyshortcuts="ArrowUp ArrowDown Home End" onKeyDown={(event) => navigatePaletteCycle(event, cycle.id)} onClick={(event?: React.MouseEvent<HTMLButtonElement>) => { if (!event?.defaultPrevented) openCycle(cycle, cycle); }}><Repeat2 size={12} /><span><strong>{cycle.name}</strong><small>{cycle.fromIndex}–{cycle.toIndex} · {cycle.direction} · {cycle.stepMs}ms</small></span></button><button title="Delete palette cycle" aria-disabled={paletteActionPending} onClick={(event) => { if (!event.defaultPrevented) void deletePaletteCycle(cycle.id, event.currentTarget); }}><Trash2 size={12} /></button></div>)}</div>}
      </div>
      </MapSetupDisclosure>
      <div className="conversion-editor" aria-busy={paletteActionPending}>
        <div className="section-heading">
          <span>Image conversion</span>
        </div>
        <label className="field">
          <span>Dithering</span>
          <select
            aria-disabled={paletteActionPending}
            value={document.conversionDefaults.dithering}
            ref={bindConversionField("dithering")}
            onChange={(event) => { if (event?.defaultPrevented) return; if (ownsConversionField("dithering", event.currentTarget)) void updateConversionDefaults("Change pixel conversion", { dithering: event.currentTarget.value as PixelDocument["conversionDefaults"]["dithering"] }); }}
          >
            <option value="none">None</option>
            <option value="bayer-4x4">Bayer 4×4</option>
            <option value="floyd-steinberg">Floyd–Steinberg</option>
          </select>
        </label>
        <label className="field">
          <span>
            Alpha threshold ·{" "}
            {Math.round(document.conversionDefaults.alphaThreshold * 100)}%
          </span>
          <input
            type="range"
            aria-disabled={paletteActionPending}
            min="0"
            max="100"
            value={Math.round(document.conversionDefaults.alphaThreshold * 100)}
            ref={bindConversionField("alphaThreshold")}
            onChange={(event) => { if (event?.defaultPrevented) return; if (ownsConversionField("alphaThreshold", event.currentTarget)) void updateConversionDefaults("Change alpha threshold", { alphaThreshold: Number(event.currentTarget.value) / 100 }); }}
          />
        </label>
        <small>
          Area resize · nearest palette in OKLab · source retained for
          reproducible conversion.
        </small>
      </div>
    </section>
    {cycleDraft && <ModalShell key={cycleSourceRef.current?.id} title={document.paletteCycles.some((cycle) => cycle.id === cycleDraft.id) ? "Edit palette cycle" : "Add palette cycle"} description="Cycle an exact indexed range without changing stored pixels." onClose={closeCycle} className="palette-cycle-dialog">
      <form onSubmit={(event) => { if (event.defaultPrevented) return; event.preventDefault(); if (!cycleError) void saveCycle(); }}>
        <fieldset className="palette-cycle-fields" disabled={cyclePending} aria-busy={cyclePending}><div className="entry-dialog-body palette-cycle-grid">
          <label className="dialog-field cycle-name-field"><span>Name</span><input ref={(source) => { if (source) cycleNameSourceRef.current = { source, lease: cycleFieldLease }; else if (cycleNameSourceRef.current?.lease === cycleFieldLease) cycleNameSourceRef.current = undefined; }} autoFocus maxLength={200} value={cycleDraft.name} onChange={(event) => { if (event?.defaultPrevented) return; if (!event.currentTarget.isConnected || cycleNameSourceRef.current?.source !== event.currentTarget || cycleNameSourceRef.current?.lease !== cycleFieldLease) return; updateCycleDraft({ name: event.currentTarget.value }); }} /></label>
          <label className="dialog-field"><span>First index</span><input ref={(source) => { if (source) cycleFromSourceRef.current = { source, lease: cycleFieldLease }; else if (cycleFromSourceRef.current?.lease === cycleFieldLease) cycleFromSourceRef.current = undefined; }} type="number" min={1} max={document.palette.length - 1} value={cycleDraft.fromIndex} onChange={(event) => { if (event?.defaultPrevented) return; if (!event.currentTarget.isConnected || cycleFromSourceRef.current?.source !== event.currentTarget || cycleFromSourceRef.current?.lease !== cycleFieldLease) return; updateCycleDraft({ fromIndex: event.currentTarget.value }); }} /></label>
          <label className="dialog-field"><span>Last index</span><input ref={(source) => { if (source) cycleToSourceRef.current = { source, lease: cycleFieldLease }; else if (cycleToSourceRef.current?.lease === cycleFieldLease) cycleToSourceRef.current = undefined; }} type="number" min={1} max={document.palette.length - 1} value={cycleDraft.toIndex} onChange={(event) => { if (event?.defaultPrevented) return; if (!event.currentTarget.isConnected || cycleToSourceRef.current?.source !== event.currentTarget || cycleToSourceRef.current?.lease !== cycleFieldLease) return; updateCycleDraft({ toIndex: event.currentTarget.value }); }} /></label>
          <label className="dialog-field"><span>Direction</span><select ref={(source) => { if (source) cycleDirectionSourceRef.current = { source, lease: cycleFieldLease }; else if (cycleDirectionSourceRef.current?.lease === cycleFieldLease) cycleDirectionSourceRef.current = undefined; }} value={cycleDraft.direction} onChange={(event) => { if (event?.defaultPrevented) return; if (!event.currentTarget.isConnected || cycleDirectionSourceRef.current?.source !== event.currentTarget || cycleDirectionSourceRef.current?.lease !== cycleFieldLease) return; updateCycleDraft({ direction: event.currentTarget.value as PaletteCycle["direction"] }); }}><option value="forward">Forward</option><option value="reverse">Reverse</option></select></label>
          <label className="dialog-field"><span>Step (ms)</span><input ref={(source) => { if (source) cycleStepSourceRef.current = { source, lease: cycleFieldLease }; else if (cycleStepSourceRef.current?.lease === cycleFieldLease) cycleStepSourceRef.current = undefined; }} type="number" min={16} max={60_000} value={cycleDraft.stepMs} onChange={(event) => { if (event?.defaultPrevented) return; if (!event.currentTarget.isConnected || cycleStepSourceRef.current?.source !== event.currentTarget || cycleStepSourceRef.current?.lease !== cycleFieldLease) return; updateCycleDraft({ stepMs: event.currentTarget.value }); }} /></label>
          <div className="entry-dialog-preview cycle-range-preview"><strong>Preview contract</strong><span>{cycleError ?? (cycleReview?.cycle ? (cycleReview.cycle.toIndex - cycleReview.cycle.fromIndex + 1) + " colors · " + (1000 / cycleReview.cycle.stepMs).toFixed(2) + " steps/second" : "Complete the cycle settings.")}</span></div>
          {cycleError && <p className="entry-dialog-error" role="alert">{cycleError}</p>}
        </div></fieldset>
        {cycleActionError && <p className="entry-dialog-error" role="alert">{cycleActionError}</p>}
        <footer className="modal-footer"><button type="button" className="secondary-modal-button" onClick={closeCycle}>Cancel</button><button type="submit" className="primary-modal-button" aria-disabled={cyclePending || paletteActionPending || Boolean(cycleError)}>{cyclePending ? "Saving…" : "Save cycle"}</button></footer>
      </form>
    </ModalShell>}
    </>
  );
}

function AgentSetupResultDialog({
  result,
  onClose,
}: {
  result: AgentClientSetupResult;
  onClose: () => void;
}) {
  return (
    <ModalShell
      title={`Connect ${result.clientName}`}
      description="Add this no-secret stdio bridge once. AIDraw does not edit client configuration files."
      onClose={onClose}
      className="codex-setup-dialog"
    >
      <div className="codex-setup-body">
        <div
          className="codex-setup-emblem is-ready"
        >
          <Bot size={27} />
        </div>
        <div className="codex-setup-copy">
          <strong>
            One-time client setup
          </strong>
          <p>{result.message}</p>
        </div>
        {result.setupSnippet && (
          <div className="agent-setup-snippet">
            <span>Stable stdio configuration</span>
            <code>{result.setupSnippet}</code>
            <CopyTextButton text={result.setupSnippet} label="Copy configuration" />
          </div>
        )}
        <div className="restart-required"><span>Automatic reconnect</span><strong>Keep this configuration across AIDraw restarts.</strong><p>The bridge resolves each live engine internally; no URL, bearer, password, or per-launch value is stored in the client.</p></div>
      </div>
      <footer className="modal-footer">
        <button
          type="button"
          className="primary-modal-button"
          autoFocus
          onClick={onClose}
        >
          Got it
        </button>
      </footer>
    </ModalShell>
  );
}

function CheckpointComparisonDialog({
  comparison,
  pixelArt,
  onClose,
  onRestore,
  onMerge,
  actionError,
}: {
  comparison: CheckpointComparisonResult;
  pixelArt: boolean;
  onClose: () => void;
  onRestore: () => Promise<void>;
  onMerge: (sourceIds: string[]) => Promise<void>;
  actionError?: string;
}) {
  const [mode, setMode] = useState<"side-by-side" | "overlay">("side-by-side");
  const [opacity, setOpacity] = useState(50);
  const [pending, setPending, pendingRef] = usePointerState<"restore" | "merge" | undefined>(undefined);
  const restoring = pending === "restore";
  const merging = pending === "merge";
  const [selectedCandidates, setSelectedCandidates, selectedCandidatesRef] = usePointerState<string[]>([]);
  const [error, setError] = useState<string>();
  const active = useRef(true);
  useLayoutEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  const close = () => { if (active.current && !pendingRef.current) { active.current = false; onClose(); } };
  const changeCandidate = (id: string, selected: boolean) => {
    if (!active.current || pendingRef.current) return;
    setSelectedCandidates((current) => selected ? [...new Set([...current, id])] : current.filter((entry) => entry !== id));
  };
  const run = async (action: "restore" | "merge") => {
    if (!active.current || pendingRef.current) return;
    const sourceIds = [...selectedCandidatesRef.current];
    if (action === "merge" && sourceIds.length === 0) return;
    setPending(action); setError(undefined);
    try {
      if (action === "merge") await onMerge(sourceIds);
      else await onRestore();
    } catch {
      if (active.current) setError(`Checkpoint ${action} could not be confirmed. Check the current document before trying again; this comparison and your choices are retained.`);
    } finally { if (active.current) setPending(undefined); }
  };
  const previewWidth = Math.max(comparison.saved.width, comparison.current.width);
  const previewHeight = Math.max(comparison.saved.height, comparison.current.height);
  return (
    <ModalShell
      title={`Compare · ${comparison.checkpoint.name}`}
      description={`Saved at revision ${comparison.saved.revision}; current revision ${comparison.current.revision}. Both views are rendered from editable canonical state.`}
      className="checkpoint-comparison-dialog"
      onClose={close}
    >
      <div className="checkpoint-compare-toolbar">
        <button className={mode === "side-by-side" ? "is-active" : ""} onClick={() => { if (active.current) setMode("side-by-side"); }}>Side by side</button>
        <button className={mode === "overlay" ? "is-active" : ""} onClick={() => { if (active.current) setMode("overlay"); }}>Overlay</button>
        {mode === "overlay" && (
          <label>
            <span>Current {opacity}%</span>
            <input type="range" min="0" max="100" value={opacity} onChange={(event) => { if (active.current) setOpacity(Number(event.target.value)); }} />
          </label>
        )}
      </div>
      <div className={`checkpoint-compare-stage is-${mode}`}>
        {(["saved", "current"] as const).map((side) => {
          const preview = comparison[side];
          const label = side === "saved" ? `${comparison.checkpoint.name} checkpoint` : "Current document";
          return <figure key={side} className={`checkpoint-${side}`} style={side === "current" && mode === "overlay" ? { opacity: opacity / 100 } : undefined}>
            <figcaption>{side === "saved" ? "Checkpoint" : "Current"} · {preview.width} × {preview.height} px</figcaption>
            <svg role="img" aria-label={label} className={pixelArt ? "is-pixel-art" : undefined} viewBox={`0 0 ${previewWidth} ${previewHeight}`} preserveAspectRatio="xMidYMid meet">
              <image href={preview.dataUrl} x="0" y="0" width={preview.width} height={preview.height} />
            </svg>
          </figure>;
        })}
      </div>
      <div className="checkpoint-merge-panel">
        <span><strong>Selective merge</strong><small>Duplicate chosen top-level layers or project assets into the current branch without replacing it.</small></span>
        <div className="checkpoint-merge-candidates">{comparison.candidates.map((candidate) => <label key={candidate.id}><input type="checkbox" checked={selectedCandidates.includes(candidate.id)} disabled={Boolean(pending)} onChange={(event) => changeCandidate(candidate.id, event.target.checked)} /><span><strong>{candidate.name}</strong><small>{candidate.detail}</small></span></label>)}</div>
      </div>
      {(error || actionError) && <p className="checkpoint-action-error" role="alert">{error || actionError}</p>}
      <footer className="modal-footer checkpoint-compare-footer" aria-busy={Boolean(pending)}>
        <span>Reject leaves the current branch untouched.</span>
        <button disabled={Boolean(pending)} onClick={close}>Reject</button>
        <button disabled={Boolean(pending) || selectedCandidates.length === 0} onClick={() => run("merge")}>{merging ? "Merging…" : `Merge selected${selectedCandidates.length ? ` (${selectedCandidates.length})` : ""}`}</button>
        <button
          className="primary"
          disabled={Boolean(pending)}
          onClick={() => run("restore")}
        >
          {restoring ? "Restoring…" : "Accept checkpoint"}
        </button>
      </footer>
    </ModalShell>
  );
}

function InterchangeReportDialog({ documentId, report, onClose }: { documentId: string; report: InterchangeReport; onClose: () => void }) {
  const notify = useEditorStore((state) => state.notify);
  const [pending, setPending, pendingRef] = usePointerState(false);
  const [exportError, setExportError] = useState<string>();
  const lifetime = useRef({ active: true, retire: undefined as (() => void) | undefined });
  useLayoutEffect(() => {
    const owner = lifetime.current; owner.active = true;
    return () => { owner.active = false; owner.retire?.(); };
  }, []);
  const isCurrent = () => lifetime.current.active && useEditorStore.getState().snapshot?.activeDocumentId === documentId;
  const close = () => { if (isCurrent() && !pendingRef.current) { lifetime.current.active = false; onClose(); } };
  const exportReport = async () => {
    if (!isCurrent() || pendingRef.current) return;
    setPending(true); setExportError(undefined);
    let owned = true;
    const unsubscribe = useEditorStore.subscribe(() => { if (!isCurrent()) owned = false; });
    const retire = () => { owned = false; unsubscribe(); };
    lifetime.current.retire = retire;
    try {
      const result = await window.aidraw.exportInterchangeReport(report.id);
      if (!owned || !isCurrent()) return;
      if (result.exported) notify(`Saved report to ${result.filePath}.`, "success");
      else if (!result.cancelled) setExportError("The report was not exported. It may no longer be available.");
    } catch {
      if (owned && isCurrent()) setExportError("Report export could not be confirmed. Check the destination before trying again.");
    } finally {
      retire(); lifetime.current.retire = undefined;
      if (lifetime.current.active) setPending(false);
    }
  };
  const pathRows = [
    ...report.sourcePaths.map((path) => ({ label: "Source", path })),
    ...report.destinationPaths.map((path) => ({ label: "Output", path })),
  ];
  return <ModalShell title={`${report.kind === "import" ? "Import" : "Export"} report · ${report.format.toUpperCase()}`} description={`${report.status} by ${actorIdentityLabel(report.actor)} at ${new Date(report.createdAt).toLocaleString()}. This report remains available after restart.`} className="interchange-report-dialog" onClose={close}>
    <div className="interchange-report-body">
      <dl className="interchange-report-summary">
        <div><dt>Documents</dt><dd>{report.documentNames.join(", ") || "No document created"}</dd></div>
        <div><dt>Warnings</dt><dd>{report.warnings.length}</dd></div>
        <div><dt>Raster fallbacks</dt><dd>{report.rasterized.length}</dd></div>
        <div><dt>Structured reasons</dt><dd>{report.fidelity.length}</dd></div>
      </dl>
      {pathRows.length > 0 && <section><h4>Files</h4>{pathRows.map((entry, index) => <div className="interchange-path" key={`${entry.path}-${index}`}><span>{entry.label}</span><code>{entry.path}</code></div>)}</section>}
      {report.error && <section className="interchange-error"><h4>Failure</h4><p>{report.error}</p></section>}
      {report.warnings.length > 0 && <section><h4>Warnings and conversions</h4><ul>{report.warnings.map((warning, index) => <li key={`${warning}-${index}`}>{warning}</li>)}</ul></section>}
      {report.rasterized.length > 0 && <section><h4>Rasterized or flattened content</h4><ul>{report.rasterized.map((entry, index) => <li key={`${entry}-${index}`}>{entry}</li>)}</ul></section>}
      {report.fidelity.length > 0 && <section><h4>Structured fidelity reasons</h4><ul>{report.fidelity.map((entry, index) => <li key={`${entry.code}-${entry.subjectId}-${index}`}><strong>{interchangeFidelityCodeLabel(entry.code)}</strong> · {entry.subjectType} “{entry.subjectName || entry.subjectId}”{entry.detail ? ` — ${entry.detail}` : ""}</li>)}</ul></section>}
      {!report.error && report.warnings.length === 0 && report.rasterized.length === 0 && report.fidelity.length === 0 && <div className="interchange-clean">No fidelity warnings were reported by this adapter.</div>}
    </div>
    {exportError && <p className="checkpoint-action-error" role="alert">{exportError}</p>}
    <footer className="modal-footer" aria-busy={pending}><button disabled={pending} onClick={close}>Close</button><button className="primary" disabled={pending} onClick={() => void exportReport()}>{pending ? "Exporting…" : "Export report JSON"}</button></footer>
  </ModalShell>;
}

function CheckpointPanel({ document, checkpoints }: { document: AIDrawDocument; checkpoints: DocumentCheckpointSummary[] }) {
  const actions = useCheckpointActions(document.id);
  const comparison = actions.comparison;
  const blocked = Boolean(actions.pending || comparison);
  return <div className="checkpoint-panel" aria-busy={Boolean(actions.pending)}>
    <div className="section-heading"><span>Checkpoints & variants</span><small>{checkpoints.length}/32</small></div>
    <form className="checkpoint-create" onSubmit={(event) => { if (event.defaultPrevented) return; event.preventDefault(); void actions.save(); }}>
      <input aria-label="Checkpoint name" maxLength={80} placeholder="Name this branch point…" value={actions.name} onChange={(event) => actions.setName(event.target.value)} />
      <button disabled={blocked || !actions.name.trim() || actions.name.trim().length > 80}>{actions.pending === "save" ? "Saving…" : "Save state"}</button>
    </form>
    {actions.error && !comparison && <p className="checkpoint-action-error" role="alert">{actions.error}</p>}
    <div className="checkpoint-list">
      {checkpoints.map((checkpoint) => <div className="checkpoint-row" key={checkpoint.id}>
        <span className="checkpoint-icon"><Repeat2 size={12} /></span>
        <span className="checkpoint-copy"><strong>{checkpoint.name}</strong><small>{checkpoint.kind === "automatic" ? "Safety branch" : actorIdentityLabel(checkpoint.createdBy)} · r{checkpoint.sourceRevision} · {new Date(checkpoint.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</small></span>
        <span className="checkpoint-actions">
          <button title="Compare checkpoint" disabled={blocked} onClick={() => void actions.compare(checkpoint)}>Compare</button>
          <button title="Restore checkpoint" disabled={blocked} onClick={() => void actions.restore(checkpoint)}>Restore</button>
          <button className="danger" title="Delete checkpoint" disabled={blocked} onClick={() => void actions.remove(checkpoint)}><Trash2 size={10} /></button>
        </span>
      </div>)}
      {checkpoints.length === 0 && <small className="checkpoint-empty">Save an editable branch point before trying a risky human or agent change.</small>}
    </div>
    {comparison && <CheckpointComparisonDialog key={comparison.checkpoint.id} comparison={comparison} pixelArt={document.kind === "pixel"}
      actionError={actions.error} onClose={() => actions.close(comparison)}
      onRestore={() => actions.restore(comparison.checkpoint, comparison)} onMerge={(ids) => actions.merge(comparison, ids)} />}
  </div>;
}

function InterchangeReportsPanel({ documentId }: { documentId: string }) {
  const pulse = useEditorStore((state) => state.reportPulse);
  const reports = useInterchangeReports(documentId, pulse);
  return <div className="interchange-reports-panel" aria-busy={reports.loading}>
    <div className="section-heading"><span>Import & export reports</span><small>{reports.reports.length}</small><button className="report-refresh" disabled={reports.loading} onClick={reports.refresh}>Refresh</button></div>
    {reports.error && <p className="checkpoint-action-error" role="alert">{reports.error}</p>}
    <div className="interchange-report-list">
      {reports.reports.slice(0, 12).map((report) => <button className={`interchange-report-row is-${report.status}`} key={report.id} onClick={() => reports.select(report)}>
        <span className="interchange-report-icon">{report.kind === "import" ? <Upload size={12} /> : <Download size={12} />}</span>
        <span><strong>{report.kind === "import" ? "Imported" : "Exported"} {report.format.toUpperCase()}</strong><small>{new Date(report.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })} · {report.fidelity.length} coded reason{report.fidelity.length === 1 ? "" : "s"} · {report.warnings.length + report.rasterized.length} note{report.warnings.length + report.rasterized.length === 1 ? "" : "s"}</small></span>
        <em>{report.status}</em>
      </button>)}
      {reports.loading && <small className="checkpoint-empty" role="status">Loading reports…</small>}
      {!reports.loading && !reports.error && reports.reports.length === 0 && <small className="checkpoint-empty">Completed imports and exports will keep their fidelity reports here.</small>}
    </div>
    {reports.selected && <InterchangeReportDialog key={reports.selected.id} documentId={documentId} report={reports.selected} onClose={() => reports.close(reports.selected!)} />}
  </div>;
}

function DocumentActivityPanel({ document }: { document: AIDrawDocument }) {
  const snapshot = useEditorStore((state) => state.snapshot);
  const playbacks = useEditorStore((state) => state.playbacks);
  const actions = useActivityActions(document);
  const latestAgentActivity = new Map<string, string>();
  for (const entry of [...document.activity].reverse()) {
    if (entry.actor.kind === "agent" && !latestAgentActivity.has(entry.actor.id))
      latestAgentActivity.set(entry.actor.id, entry.id);
  }
  const agentHistories = new Map(
    (snapshot?.agentHistories ?? []).map((history) => [
      history.actor.id,
      history,
    ]),
  );
  return <>
      <div className="section-heading">
        <span>Document activity</span>
        <small>{document.activity.length}</small>
      </div>
      {actions.error && <p className="checkpoint-action-error" role="alert">{actions.error}</p>}
      <div className="activity-list" aria-busy={Boolean(actions.pending)}>
        {[...document.activity].reverse().map((entry) => {
          const replaying = Boolean(playbacks[`trace:${entry.transactionId}`]);
          const history = agentHistories.get(entry.actor.id);
          const isLatestForActor =
            latestAgentActivity.get(entry.actor.id) === entry.id;
          return (
            <div className="activity-row" key={entry.id}>
              <span
                className="actor-avatar"
                style={{ "--actor": entry.actor.color } as React.CSSProperties}
              >
                {entry.actor.kind === "agent" ? (
                  <Bot size={12} />
                ) : (
                  <Pencil size={12} />
                )}
              </span>
              <span className="activity-copy">
                <strong>{entry.label}</strong>
                <small>
                  {actorIdentityLabel(entry.actor)} ·{" "}
                  {new Date(entry.timestamp).toLocaleTimeString([], {
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </small>
              </span>
              {entry.actor.kind === "agent" && (
                <span className="activity-controls">
                  <button
                    disabled={replaying || Boolean(actions.pending)}
                    className={`trace-replay${replaying ? " is-replaying" : ""}`}
                    title="Replay durable agent trace"
                    onClick={() => void actions.run("replay", entry)}
                  >
                    <Play size={10} /> {replaying ? "Replaying…" : "Replay"}
                  </button>
                  {isLatestForActor && history?.canUndo && (
                    <button
                      className="agent-history-action"
                      title={`Undo the latest transaction by ${entry.actor.name}`}
                      disabled={Boolean(actions.pending) || actions.historyAwaitingRefresh}
                      onClick={() => void actions.run("undo", entry)}
                    >
                      <Undo2 size={10} /> Undo
                    </button>
                  )}
                  {isLatestForActor && history?.canRedo && (
                    <button
                      className="agent-history-action"
                      title={`Redo the latest undone transaction by ${entry.actor.name}`}
                      disabled={Boolean(actions.pending) || actions.historyAwaitingRefresh}
                      onClick={() => void actions.run("redo", entry)}
                    >
                      <Redo2 size={10} /> Redo
                    </button>
                  )}
                </span>
              )}
              <span className={`activity-state ${entry.status}`}>
                {entry.status}
              </span>
            </div>
          );
        })}
        {document.activity.length === 0 && (
          <div className="empty-panel">
            Your actions and live agent work will appear here.
          </div>
        )}
      </div>
  </>;
}

function JobApprovalCard({ job }: { job: AsyncJob }) {
  const approval = useJobApproval(job);
  return (
          <div className="approval-card" aria-busy={Boolean(approval.pending)}>
            <div className="approval-heading">
              <span
                className="actor-avatar"
                style={{ "--actor": job.actor.color } as React.CSSProperties}
              >
                <Bot size={12} />
              </span>
              <span>
                <strong>{job.approval?.title ?? job.kind}</strong>
                <small>{job.actor.name} requests approval</small>
              </span>
            </div>
            <p>{job.approval?.description ?? job.message}</p>
            {job.approval?.review?.target && (
              <div className="approval-target">
                <span>Exact path</span>
                <code>{job.approval.review.target}</code>
              </div>
            )}
            {(job.approval?.review?.fields.length ?? 0) > 0 && (
              <dl className="approval-review">
                {job.approval!.review!.fields.map((field, index) => (
                  <div
                    key={`${field.label}-${index}`}
                    className={field.tone ? `is-${field.tone}` : undefined}
                  >
                    <dt>{field.label}</dt>
                    <dd>{field.value}</dd>
                  </div>
                ))}
              </dl>
            )}
            <div className="approval-expiry">
              This request expires at{" "}
              {new Date(job.approval?.expiresAt ?? 0).toLocaleTimeString([], {
                hour: "2-digit",
                minute: "2-digit",
              })}
              .
            </div>
            {job.approval?.review?.trustFolder &&
              (job.approval.options.includes("allow-session") ||
                job.approval.options.includes("allow-always")) && (
                <div className="approval-trust-note">
                  Folder trust applies only to
                  <code>{job.approval.review.trustFolder}</code>
                  and never permits file enumeration or deletion. Existing
                  files still require approval.
                </div>
              )}
            {approval.error && <p className="checkpoint-action-error" role="alert">{approval.error}</p>}
            {approval.pending && <small role="status">Sending decision…</small>}
            {approval.settled && !approval.error && <small role="status">Decision recorded. Waiting for the job to update…</small>}
            <div className="approval-actions">
              {job.approval?.options.includes("deny") && (
                <button
                  disabled={Boolean(approval.pending) || approval.settled}
                  onClick={() => void approval.resolve("deny")}
                >
                  Deny
                </button>
              )}
              {job.approval?.options.includes("allow-once") && (
                <button
                  disabled={Boolean(approval.pending) || approval.settled}
                  className="approve"
                  onClick={() =>
                    void approval.resolve("allow-once")
                  }
                >
                  Allow once
                </button>
              )}
              {job.approval?.options.includes("allow-session") && (
                <button
                  disabled={Boolean(approval.pending) || approval.settled}
                  className="trust"
                  onClick={() =>
                    void approval.resolve("allow-session")
                  }
                >
                  Trust this session
                </button>
              )}
              {job.approval?.options.includes("allow-always") && (
                <button
                  disabled={Boolean(approval.pending) || approval.settled}
                  className="trust"
                  onClick={() =>
                    void approval.resolve("allow-always")
                  }
                >
                  Always trust folder
                </button>
              )}
            </div>
          </div>
  );
}

function ActivityPanel() {
  const snapshot = useEditorStore((state) => state.snapshot);
  const document = snapshot?.activeDocument;
  const sessions = snapshot?.mcp.sessions ?? [];
  const controls = useEngineControls();
  const setupResult = controls.setup;
  const engine = controls.engine;
  if (!document) return null;
  return (
    <div className="activity-panel">
      {(snapshot?.jobs ?? []).filter((job) => job.status === "waiting-for-user").map((job) => <JobApprovalCard key={job.id} job={job} />)}
      <div className="agent-status-card">
        <div className="agent-status-icon">
          <Bot size={19} />
        </div>
        <div>
          <strong>Agent connection</strong>
          <small>
            {snapshot?.mcp.running
              ? `Ready for local clients`
              : "Starting the local engine…"}
          </small>
        </div>
      </div>
      <div className="engine-policy" aria-busy={Boolean(controls.enginePending)}>
        <span>
          <strong>Background editing</strong>
          <small>
            Agents can keep working when you close this window.
          </small>
        </span>
        <button
          disabled={Boolean(controls.enginePending) || !engine?.startAtLoginSupported}
          aria-pressed={engine?.startsAtLogin}
          onClick={() => void controls.toggleLogin()}
        >
          {controls.enginePending === "refresh" ? "Checking…" : controls.enginePending === "toggle" ? "Updating…" : engine?.startsAtLogin ? "Starts at login" : "Start at login"}
        </button>
      </div>
      {controls.engineError && <div className="engine-action-error" role="alert"><p>{controls.engineError}</p><button className="report-refresh" disabled={Boolean(controls.enginePending)} onClick={controls.refresh}>{controls.enginePending ? "Refreshing…" : "Refresh status"}</button></div>}
      <div className="connection-actions">
        <select aria-label="Agent client" value={controls.client} disabled={controls.configuring || Boolean(setupResult)} onChange={(event) => controls.selectClient(event.target.value)}>
          {AGENT_CLIENTS.map((client) => <option key={client.id} value={client.id}>{client.name}</option>)}
        </select>
        <button disabled={controls.configuring || Boolean(setupResult)} onClick={() => void controls.showSetup()}>
          <Bot size={13} /> {controls.configuring ? "Preparing…" : "Show setup"}
        </button>
      </div>
      {controls.setupError && <p className="checkpoint-action-error" role="alert">{controls.setupError}</p>}
      {sessions.map((session) => (
        <div className="presence-row" key={session.actor.id}>
          <span
            className="actor-avatar"
            style={{ "--actor": session.actor.color } as React.CSSProperties}
          >
            <Bot size={13} />
          </span>
          <span>
            <strong>{session.actor.name}</strong>
            <small>
              {actorClientLabel(session.actor)
                ? `${actorClientLabel(session.actor)} · `
                : ""}
              {session.status} · {session.queueDepth} queued
            </small>
          </span>
        </div>
      ))}
      <CheckpointPanel key={`${document.id}:checkpoints`} document={document} checkpoints={snapshot?.checkpoints ?? []} />
      <InterchangeReportsPanel key={`${document.id}:interchange-reports`} documentId={document.id} />
      <DocumentActivityPanel key={`${document.id}:activity`} document={document} />
      {setupResult && (
        <AgentSetupResultDialog
          key={setupResult.clientId}
          result={setupResult}
          onClose={() => controls.closeSetup(setupResult)}
        />
      )}
    </div>
  );
}

function AssetsPanel({ document }: { document: AIDrawDocument }) {
  const applyTransaction = useEditorStore((state) => state.apply);
  const apply = (
    label: string,
    operations: Parameters<typeof applyTransaction>[1],
    expectedDocumentId = document.id,
    expectedDocumentRevision = document.revision,
  ) => applyTransaction(label, operations, expectedDocumentId, expectedDocumentRevision);
  const notify = useEditorStore((state) => state.notify);
  const [createCollectionOpening, setCreateCollectionOpening] = useState<ImageCollectionSourceOpening>();
  const linkLifetime = useRef({ mounted: true, pending: false, retire: undefined as (() => void) | undefined });
  const [linkPending, setLinkPending] = useState(false);
  useEffect(() => {
    const lifetime = linkLifetime.current;
    lifetime.mounted = true;
    return () => { lifetime.mounted = false; lifetime.retire?.(); };
  }, []);
  if (document.kind === "illustration") {
    const assets = Object.values(document.assets);
    return (
      <div className="assets-panel">
        <div className="panel-title">
          <span>Assets</span>
        </div>
        {assets.length === 0 ? (
          <div className="empty-panel">
            <Image size={28} />
            <span>No assets in this document.</span>
          </div>
        ) : (
          <div className="asset-grid">
            {assets.map((asset) => (
              <div className="asset-card" key={asset.id}>
                {asset.data && asset.mimeType.startsWith("image/") ? (
                  <img
                    src={`data:${asset.mimeType};base64,${asset.data}`}
                    alt=""
                  />
                ) : (
                  <Image size={20} />
                )}
                <strong>{asset.name}</strong>
                <small>{Math.ceil(asset.byteLength / 1024)} KiB</small>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }
  const assets = document.assetIds
    .map((id) => document.pixelAssets[id])
    .filter(Boolean);
  const addSprite = (event?: React.MouseEvent<HTMLButtonElement>) => {
    if (event?.defaultPrevented) return;
    return void apply("Add sprite", [
      {
        kind: "pixel.asset.add",
        asset: createPixelSprite(
          `Sprite ${assets.filter((asset) => asset.type === "sprite").length + 1}`,
        ),
      },
    ]);
  };
  const addTileset = (event?: React.MouseEvent<HTMLButtonElement>) => {
    if (event?.defaultPrevented) return;
    let sprite = assets.find((asset) => asset.type === "sprite");
    const operations: Parameters<typeof apply>[1] = [];
    if (!sprite || sprite.type !== "sprite") {
      sprite = createPixelSprite("Tileset pixels");
      operations.push({ kind: "pixel.asset.add", asset: sprite });
    }
    const columns = Math.max(1, Math.floor(sprite.width / 16));
    const rows = Math.max(1, Math.floor(sprite.height / 16));
    const tileset = createPixelTileset(
      `Tileset ${assets.filter((asset) => asset.type === "tileset").length + 1}`,
      sprite.id,
      16,
      16,
      columns,
      rows,
    );
    try {
      tileset.firstGid = nextTilesetFirstGid(assets.filter((asset): asset is PixelTileset => asset.type === "tileset"));
    } catch (error) {
      notify(error instanceof Error ? error.message : "No safe Tiled GID range remains for another tileset.", "warning");
      return;
    }
    operations.push({ kind: "pixel.asset.add", asset: tileset });
    void apply("Add tileset", operations);
  };
  const createCollection = async (opening: ImageCollectionSourceOpening, { name, sourceIds }: { name?: string; sourceIds: string[] }) => {
    const active = useEditorStore.getState().snapshot?.activeDocument;
    if (document.kind !== "pixel" || active?.kind !== "pixel") {
      notify("The active document changed. Re-open image-collection creation before applying.", "warning");
      return false;
    }
    try {
      const openingError = imageCollectionSourceOpeningGuardError(opening, document)
        ?? imageCollectionSourceOpeningGuardError(opening, active);
      if (openingError) throw new Error(openingError);
      const selected = new Set(sourceIds);
      const authoredSourceIds = opening.assetIds.filter((assetId) => selected.has(assetId));
      if (authoredSourceIds.length !== selected.size) throw new Error("One or more selected sprite sources are no longer in this document.");
      if (sourceIds.some((sourceId, index) => sourceId !== authoredSourceIds[index])) throw new Error("The project source order changed. Re-open image-collection creation before applying.");
      const collection = createImageCollectionTileset(active, name ?? "Image collection", authoredSourceIds);
      return await apply("Create image collection", [
        { kind: "pixel.asset.add", asset: collection },
        { kind: "pixel.active-asset.set", assetId: collection.id },
      ], active.id, active.revision);
    } catch (error) {
      const current = useEditorStore.getState().snapshot?.activeDocument;
      if (linkLifetime.current.mounted && current?.kind === "pixel" && current.id === opening.documentId) notify(error instanceof Error ? error.message : "The image collection could not be created.", "warning");
      return false;
    }
  };
  const addMap = (event?: React.MouseEvent<HTMLButtonElement>) => {
    if (event?.defaultPrevented) return;
    const map = createPixelTilemap(
      `Map ${assets.filter((asset) => asset.type === "tilemap").length + 1}`,
    );
    map.tilesetIds = assets
      .filter((asset) => asset.type === "tileset")
      .map((asset) => asset.id);
    void apply("Add tilemap", [{ kind: "pixel.asset.add", asset: map }]);
  };
  const packProject = (event?: React.MouseEvent<HTMLButtonElement>) => {
    if (event?.defaultPrevented) return;
    if (linkLifetime.current.pending) return;
    try {
      const linkedAssets = packPixelLinks(document);
      void apply("Pack project links", [
        { kind: "pixel.links.replace", linkedAssets, expectedRevision: document.revision },
      ]);
    } catch (error) {
      notify(
        error instanceof Error ? error.message : "Project links could not be packed.",
        "warning",
      );
    }
  };
  const manageLink = async (linkId: string, action: PixelLinkAction) => {
    const lifetime = linkLifetime.current;
    const active = useEditorStore.getState().snapshot?.activeDocument;
    if (!lifetime.mounted || lifetime.pending || active?.id !== document.id || active.revision !== document.revision) return;
    lifetime.pending = true;
    setLinkPending(true);
    let owned = true;
    const isCurrent = () => owned && lifetime.mounted && useEditorStore.getState().snapshot?.activeDocument?.id === document.id;
    const unsubscribe = useEditorStore.subscribe(() => { if (!isCurrent()) owned = false; });
    lifetime.retire = () => { owned = false; unsubscribe(); };
    try {
      const result = await window.aidraw.managePixelLink(document.id, linkId, action);
      if (!isCurrent() || result.cancelled) return;
      if (result.updated) notify(result.message ?? "Project link updated.", "success");
      else if (result.message) notify(result.message, "warning");
    } catch (error) {
      if (isCurrent()) notify(`${error instanceof Error ? `${error.message} ` : ""}The project-link update could not be confirmed. Check the project and any selected file before trying again.`, "warning");
    } finally {
      unsubscribe();
      lifetime.retire = undefined;
      lifetime.pending = false;
      if (lifetime.mounted) setLinkPending(false);
    }
  };
  return (
    <div className="assets-panel">
      <div className="panel-title">
        <span>Project assets</span>
        <span className="asset-add-actions">
          <button onClick={addSprite}>Sprite</button>
          <button onClick={addTileset}>Tileset</button>
          <button onClick={(event) => { if (event?.defaultPrevented) return; return setCreateCollectionOpening(createImageCollectionSourceOpening(document, "create", {
            defaultName: `Image collection ${assets.filter((asset) => asset.type === "tileset" && !asset.spriteAssetId).length + 1}`,
          })); }}>Image collection</button>
          <button onClick={addMap}>Map</button>
        </span>
      </div>
      <PixelAssetChooser key={document.id} assets={assets} activeAssetId={document.activeAssetId} onSelect={(assetId) => {
        void apply("Select project asset", [{ kind: "pixel.active-asset.set", assetId }]);
      }} />
      <div className="pack-project-note">
        <strong>
          Linked project assets ·{" "}
          {
            document.linkedAssets.filter((link) => link.mode === "linked")
              .length
          }
        </strong>
        <small>
          External links retain relative paths, hashes, and cached source data.
          Pack Project embeds them for sharing.
        </small>
        {document.linkedAssets.length === 0 ? (
          <span className="project-link-empty">Imported Tiled sources will appear here.</span>
        ) : (
          <div className="project-link-list" aria-label="Linked project assets">
            {document.linkedAssets.map((link) => {
              const health = pixelLinkHealth(document, link);
              const status = health === "ready"
                ? link.mode === "embedded" ? "Embedded" : "Linked"
                : health === "hash-mismatch" ? "Hash mismatch"
                  : health === "missing-path" ? "Missing path" : "Missing cache";
              return (
                <div className="project-link-row" key={link.id}>
                  <span className="project-link-summary" title={link.relativePath ?? link.name}>
                    <strong>{link.name}</strong>
                    <small className={health === "ready" ? "is-ready" : "is-error"}>{status}</small>
                  </span>
                  <span className="project-link-actions">
                    {link.mode === "linked" ? (
                      <button type="button" disabled={health !== "ready"} aria-disabled={linkPending} onClick={(event) => { if (event?.defaultPrevented) return; void manageLink(link.id, "embed"); }}>Embed</button>
                    ) : (
                      <button type="button" disabled={health !== "ready"} aria-disabled={linkPending} onClick={(event) => { if (event?.defaultPrevented) return; void manageLink(link.id, "extract"); }}>Extract</button>
                    )}
                    <button type="button" aria-disabled={linkPending} onClick={(event) => { if (event?.defaultPrevented) return; void manageLink(link.id, "relink"); }}>Relink</button>
                  </span>
                </div>
              );
            })}
          </div>
        )}
        <button
          aria-disabled={linkPending}
          disabled={
            !document.linkedAssets.some((link) => link.mode === "linked")
          }
          onClick={packProject}
        >
          Pack Project
        </button>
      </div>
      {createCollectionOpening && <ImageCollectionSourceDialog
        opening={createCollectionOpening}
        currentDocument={document}
        onSubmit={createCollection}
        onClose={() => setCreateCollectionOpening(undefined)}
      />}
    </div>
  );
}

function RightSidebar({
  document,
  collapsed,
  savedWidth,
  effectiveWidth,
  maximumEffectiveWidth,
  onResizePreview,
  onResizeCommit,
  onResizeCancel,
  onResetLayout,
}: {
  document: AIDrawDocument;
  collapsed: boolean;
  savedWidth: number;
  effectiveWidth: number;
  maximumEffectiveWidth: number;
  onResizePreview: (width: number) => void;
  onResizeCommit: (width: number) => void;
  onResizeCancel: () => void;
  onResetLayout: () => void;
}) {
  const panel = useEditorStore((state) => state.rightPanel);
  const visiblePanel = panel === "animation" && document.kind !== "illustration" ? "layers" : panel;
  const setPanel = useEditorStore((state) => state.setRightPanel);
  const applyTransaction = useEditorStore((state) => state.apply);
  const apply = (label: string, operations: Parameters<typeof applyTransaction>[1]) =>
    applyTransaction(label, operations, document.id, document.revision);
  const panelOrder: Array<"layers" | "assets" | "animation" | "activity"> = document.kind === "illustration" ? ["layers", "assets", "animation", "activity"] : ["layers", "assets", "activity"];
  const handlePanelKeys = (event: React.KeyboardEvent<HTMLElement>) => {
    if (event.defaultPrevented || event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    const current = panelOrder.findIndex((panel) => event.currentTarget.querySelector(`#inspector-tab-${panel}`) === event.target);
    if (current < 0) return;
    event.preventDefault();
    event.stopPropagation();
    const next = event.key === "Home" ? 0 : event.key === "End" ? panelOrder.length - 1 : (current + (event.key === "ArrowRight" ? 1 : -1) + panelOrder.length) % panelOrder.length;
    setPanel(panelOrder[next]);
    event.currentTarget.querySelector<HTMLButtonElement>(`#inspector-tab-${panelOrder[next]}`)?.focus({ preventScroll: true });
  };
  const addIllustrationLayer = async (type: IllustrationLayer["type"]) => {
    const state = useEditorStore.getState(), selection = state.selectedEntityIds;
    if (document.kind !== "illustration" || state.snapshot?.activeDocument?.id !== document.id) return;
    const layer = newIllustrationLayer(type, Object.keys(document.layers).length + 1);
    if (await apply("Add " + type + " layer", [{ kind: "illustration.layer.add", layer }])) {
      const current = useEditorStore.getState();
      if (current.snapshot?.activeDocument?.id === document.id && current.selectedEntityIds === selection) current.setSelectedEntity(layer.id);
    }
  };
  const pixelLayerButtons = useRef(new Map<string, HTMLButtonElement>());
  const { addLayer: addPixelLayer, pending: pixelLayerCreationPending } = usePixelLayerCreation(document, !collapsed && visiblePanel === "layers", pixelLayerButtons);
  return (
    <aside id="inspector-sidebar" className="right-sidebar" aria-label="Inspector sidebar" hidden={collapsed}>
      <InspectorLayoutControls
        collapsed={collapsed}
        savedWidth={savedWidth}
        effectiveWidth={effectiveWidth}
        maximumEffectiveWidth={maximumEffectiveWidth}
        onResizePreview={onResizePreview}
        onResizeCommit={onResizeCommit}
        onResizeCancel={onResizeCancel}
        onReset={onResetLayout}
      />
      <nav className="panel-tabs" role="tablist" aria-label="Inspector panels" onKeyDown={handlePanelKeys}>
        <button
          id="inspector-tab-layers"
          role="tab"
          aria-selected={visiblePanel === "layers"}
          aria-controls="inspector-panel"
          tabIndex={visiblePanel === "layers" ? 0 : -1}
          className={visiblePanel === "layers" ? "is-active" : ""}
          onClick={(event) => { if (event?.defaultPrevented) return; return setPanel("layers"); }}
          title="Layers"
        >
          <Layers3 size={17} />
          <span>Layers</span>
        </button>
        <button
          id="inspector-tab-assets"
          role="tab"
          aria-selected={visiblePanel === "assets"}
          aria-controls="inspector-panel"
          tabIndex={visiblePanel === "assets" ? 0 : -1}
          className={visiblePanel === "assets" ? "is-active" : ""}
          onClick={(event) => { if (event?.defaultPrevented) return; return setPanel("assets"); }}
          title="Assets"
        >
          <Image size={17} />
          <span>Assets</span>
        </button>
        {document.kind === "illustration" && <button
          id="inspector-tab-animation"
          role="tab"
          aria-selected={visiblePanel === "animation"}
          aria-controls="inspector-panel"
          tabIndex={visiblePanel === "animation" ? 0 : -1}
          className={visiblePanel === "animation" ? "is-active" : ""}
          onClick={(event) => { if (event?.defaultPrevented) return; return setPanel("animation"); }}
          title="Animate"
        >
          <Play size={17} />
          <span>Animate</span>
        </button>}
        <button
          id="inspector-tab-activity"
          role="tab"
          aria-selected={visiblePanel === "activity"}
          aria-controls="inspector-panel"
          tabIndex={visiblePanel === "activity" ? 0 : -1}
          className={visiblePanel === "activity" ? "is-active" : ""}
          onClick={(event) => { if (event?.defaultPrevented) return; return setPanel("activity"); }}
          title="Activity"
        >
          <ListTree size={17} />
          <span>Activity</span>
        </button>
      </nav>
      <div id="inspector-panel" className="panel-content" role="tabpanel" aria-labelledby={`inspector-tab-${visiblePanel}`} tabIndex={0}>
        {visiblePanel === "layers" && (
          <>
            <div className="panel-title">
              <span>
                {document.kind === "pixel" && document.pixelAssets[document.activeAssetId]?.type === "sprite" ? "Layers & cels" : "Layers"}
              </span>
              {document.kind === "illustration" ? (
                <span className="layer-add-actions illustration-layer-add-actions">
                  <button
                    title="Add vector layer" aria-label="Add vector layer"
                    onClick={(event) => { if (event?.defaultPrevented) return; return addIllustrationLayer("vector"); }}
                  >
                    + Vector
                  </button>
                  <button
                    title="Add paint layer" aria-label="Add paint layer"
                    onClick={(event) => { if (event?.defaultPrevented) return; return addIllustrationLayer("paint"); }}
                  >
                    + Paint
                  </button>
                  <button
                    title="Add group layer"
                    onClick={(event) => { if (event?.defaultPrevented) return; return addIllustrationLayer("group"); }}
                  >
                    + Group
                  </button>
                </span>
              ) : (
                <span className="layer-add-actions">
                  {document.pixelAssets[document.activeAssetId]?.type ===
                    "sprite" && (
                    <button
                      title="Add pixel layer"
                      aria-disabled={pixelLayerCreationPending}
                      onClick={(event) => { if (event?.defaultPrevented) return; void addPixelLayer("pixel", event.currentTarget); }}
                    >
                      + Pixels
                    </button>
                  )}
                  {document.pixelAssets[document.activeAssetId]?.type ===
                    "tilemap" && (
                    <>
                      <button
                        title="Add tile layer"
                        aria-disabled={pixelLayerCreationPending}
                        onClick={(event) => { if (event?.defaultPrevented) return; void addPixelLayer("tile", event.currentTarget); }}
                      >
                        + Tile
                      </button>
                      <button
                        title="Add object layer"
                        aria-disabled={pixelLayerCreationPending}
                        onClick={(event) => { if (event?.defaultPrevented) return; void addPixelLayer("object", event.currentTarget); }}
                      >
                        + Object
                      </button>
                    </>
                  )}
                  <button
                    disabled={
                      document.pixelAssets[document.activeAssetId]?.type ===
                      "tileset"
                    }
                    title="Add group layer"
                    aria-disabled={pixelLayerCreationPending}
                    onClick={(event) => { if (event?.defaultPrevented) return; void addPixelLayer("group", event.currentTarget); }}
                  >
                    + Group
                  </button>
                </span>
              )}
            </div>
            {document.kind === "illustration" ? (
              <>
                <IllustrationLayers document={document} />
                <ObjectInspector document={document} />
                <DrawingColors />
                <details className="studio-section" key={document.id}>
                  <summary>Artboard &amp; guides <small>{document.artboard.width} × {document.artboard.height} px</small></summary>
                  <ArtboardInspector document={document} />
                </details>
              </>
            ) : (
              <PixelLayers document={document} layerButtonRefs={pixelLayerButtons} />
            )}
            {document.kind === "pixel" && (document.pixelAssets[document.activeAssetId]?.type === "tilemap"
              ? <details className="studio-section" key={document.id}>
                  <summary>Tile artwork colors <small>{document.palette.length} colors</small></summary>
                  <PalettePanel document={document} />
                </details>
              : <PalettePanel key={document.id} document={document} />)}
          </>
        )}
        {visiblePanel === "assets" && <AssetsPanel key={document.id} document={document} />}
        {visiblePanel === "animation" && document.kind === "illustration" && <IllustrationAnimationPanel key={document.id} document={document} />}
        {visiblePanel === "activity" && <ActivityPanel />}
      </div>
    </aside>
  );
}

function StatusBar({ document }: { document: AIDrawDocument }) {
  const zoom = useEditorStore((state) => state.zoom);
  const canvasView = useEditorStore(state => state.canvasView);
  const minZoom = Math.log2(canvasView?.minZoom ?? 0.05);
  const maxZoom = Math.log2(canvasView?.maxZoom ?? 64);
  const actualPercent = (canvasView?.scale ?? zoom) * 100;
  const zoomLabel = (actualPercent < 1 ? actualPercent.toFixed(2) : Math.round(actualPercent)) + "%";
  const setZoom = useEditorStore((state) => state.setZoom);
  const agents = useEditorStore((state) => state.snapshot?.mcp.sessions ?? []);
  const zoomSources = useRef<Partial<Record<'out' | 'in' | 'range', { source: HTMLElement; lease: object }>>>({});
  const zoomLease = {};
  const bindZoomSource = (key: 'out' | 'in' | 'range') => (source: HTMLElement | null) => {
    if (source) zoomSources.current[key] = { source, lease: zoomLease };
    else if (zoomSources.current[key]?.lease === zoomLease) delete zoomSources.current[key];
  };
  const readZoomSource = (key: 'out' | 'in' | 'range', source: HTMLElement, handled: boolean) => {
    if (handled || !source.isConnected || zoomSources.current[key]?.source !== source || zoomSources.current[key]?.lease !== zoomLease) return;
    const state = useEditorStore.getState(), current = state.snapshot?.activeDocument;
    if (!current || current.id !== document.id || current.kind !== document.kind
      || (current.kind === 'pixel' && document.kind === 'pixel' && current.activeAssetId !== document.activeAssetId)
      || !Number.isFinite(state.zoom) || state.zoom <= 0) return;
    return state.zoom;
  };
  return (
    <footer className="statusbar" aria-label="Document status and canvas zoom">
      <div className="status-mode">
        <span className={`mode-dot ${document.kind}`} />
        {document.kind === "pixel" ? "Pixel Art" : "Illustration"}
      </div>
      <span className="status-divider" />
      <span>
        {document.kind === "illustration"
          ? `${document.artboard.width} × ${document.artboard.height} px`
          : (() => {
              const asset = document.pixelAssets[document.activeAssetId];
              return asset?.type === "sprite"
                ? `${asset.width} × ${asset.height} px`
                : asset?.type === "tilemap"
                  ? `${asset.width} × ${asset.height} tiles`
                  : (asset?.type ?? "");
            })()}
      </span>
      {document.kind === "pixel" && (
        <>
          <span className="status-divider" />
          <span>Indexed color</span>
        </>
      )}
      <span className="status-divider" />
      <span className="save-state">{document.dirty ? "Unsaved changes" : document.filePath ? "Saved" : "New document"}</span>
      <div className="status-spacer" />
      {agents.length > 0 && (
        <div className="status-agents">
          {agents.slice(0, 4).map((entry) => (
            <span
              key={entry.actor.id}
              className="tiny-actor"
              role="img"
              aria-label={actorIdentityLabel(entry.actor)}
              style={{ "--actor": entry.actor.color } as React.CSSProperties}
              title={actorIdentityLabel(entry.actor)}
            >
              <Bot size={11} />
            </span>
          ))}
        </div>
      )}
      <button
        className="stop-agents"
        onClick={() => void window.aidraw.stopAgents(document.id)}
        disabled={agents.length === 0}
        aria-label="Stop all agents working on this document"
      >
        <OctagonX size={14} /> Stop All Agents
      </button>
      <div className="zoom-control">
        <button type="button" className="view-size" title="Fit and center the canvas" onClick={() => canvasView?.center(false)}><Maximize size={13}/> Fit</button>
        <button type="button" className="view-size" title="Actual size" onClick={() => canvasView?.center(true)}>1:1</button>
        <button
          aria-label="Zoom out"
          ref={bindZoomSource('out')}
          onClick={(event) => { const current = readZoomSource('out', event.currentTarget, event.defaultPrevented); if (current !== undefined) setZoom(current / (document.kind === "pixel" ? 2 : 1.25)); }}
        >
          −
        </button>
        <input
          aria-label="Canvas zoom"
          aria-valuetext={zoomLabel}
          ref={bindZoomSource('range')}
          type="range"
          min={0}
          max={1000}
          value={Math.round((Math.log2(zoom) - minZoom) * 1000 / (maxZoom - minZoom))}
          onChange={(event) => {
            if (readZoomSource('range', event.currentTarget, event.defaultPrevented) === undefined || !event.currentTarget.value.trim()) return;
            const position = Number(event.currentTarget.value);
            if (!Number.isFinite(position) || position < 0 || position > 1000) return;
            setZoom(2 ** (minZoom + position / 1000 * (maxZoom - minZoom)));
          }}
        />
        <button
          aria-label="Zoom in"
          ref={bindZoomSource('in')}
          onClick={(event) => { const current = readZoomSource('in', event.currentTarget, event.defaultPrevented); if (current !== undefined) setZoom(current * (document.kind === "pixel" ? 2 : 1.25)); }}
        >
          +
        </button>
        <output aria-live="polite">{zoomLabel}</output>
      </div>
    </footer>
  );
}

function LoadingScreen({ error, onRetry }: { error?: string; onRetry: () => void }) {
  return (
    <div className="loading-screen" role={error ? "alert" : "status"} aria-live="polite">
      <span className="brand-mark large">
        <span />
        <span />
        <span />
      </span>
      <strong>{error ? "The workspace is unavailable" : "Warming up the canvas…"}</strong>
      {error && <><p>{error}</p><button type="button" className="primary-modal-button" onClick={onRetry}>Retry loading</button></>}
    </div>
  );
}

function focusInspectorToggle(): void {
  window.requestAnimationFrame(() => globalThis.document.getElementById("inspector-toggle-button")?.focus());
}

function focusActiveInspectorTab(): void {
  window.requestAnimationFrame(() => {
    const state = useEditorStore.getState();
    const panel = state.rightPanel === "animation" && state.snapshot?.activeDocument?.kind !== "illustration"
      ? "layers"
      : state.rightPanel;
    globalThis.document.getElementById(`inspector-tab-${panel}`)?.focus();
  });
}

function toggleInspectorAndMoveFocus(): void {
  const state = useEditorStore.getState();
  const nextCollapsed = !state.workspaceLayoutPreferences.inspectorCollapsed;
  state.setWorkspaceLayoutPreferences({
    ...state.workspaceLayoutPreferences,
    inspectorCollapsed: nextCollapsed,
  });
  if (nextCollapsed) focusInspectorToggle();
  else focusActiveInspectorTab();
}

export function App() {
  const initialize = useEditorStore((state) => state.initialize);
  const snapshot = useEditorStore((state) => state.snapshot);
  const loading = useEditorStore((state) => state.loading);
  const initializationError = useEditorStore((state) => state.initializationError);
  const toast = useEditorStore((state) => state.toast);
  const canvasAnimation = useEditorStore((state) => state.canvasAnimation);
  const workspaceLayoutPreferences = useEditorStore((state) => state.workspaceLayoutPreferences);
  const shortcutPreferences = useEditorStore((state) => state.shortcutPreferences);
  const setShortcutPreferences = useEditorStore((state) => state.setShortcutPreferences);
  const [shortcutReferenceOpen, setShortcutReferenceOpen] = useState(false);
  const [viewportWidth, setViewportWidth] = useState(() => window.innerWidth);
  const [compactControls, setCompactControls] = useState(() => window.innerHeight < 680);
  const [inspectorResizePreview, setInspectorResizePreview] = useState<number>();
  const cancelInspectorResize = useCallback(() => setInspectorResizePreview(undefined), []);
  const document = snapshot?.activeDocument;
  const canvasDocument = useMemo(() => document?.kind === "illustration" && canvasAnimation?.illustrationTimeMs !== undefined ? illustrationAtTime(document, canvasAnimation.illustrationTimeMs) : document, [canvasAnimation, document]);

  useEffect(() => {
    void initialize();
  }, [initialize]);

  useEffect(() => {
    const measure = () => {
      setViewportWidth(window.innerWidth);
      setCompactControls(window.innerHeight < 680);
    };
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, []);

  useEffect(() => {
    let active = true;
    const onShortcutHelp = (event: KeyboardEvent) => {
      if (!active || event.defaultPrevented || event.isComposing) return;
      if (!shortcutHelpRequested(event)) return;
      const state = useEditorStore.getState();
      if (state.loading || state.initializationError || !state.snapshot?.activeDocument) return;
      if (event.key !== "F1" && (
        event.target instanceof HTMLInputElement ||
        event.target instanceof HTMLTextAreaElement ||
        event.target instanceof HTMLSelectElement ||
        (event.target instanceof HTMLElement && event.target.isContentEditable)
      )) return;
      if (globalThis.document.querySelector('[aria-modal="true"]')) return;
      event.preventDefault();
      setShortcutReferenceOpen(true);
    };
    window.addEventListener("keydown", onShortcutHelp);
    return () => { active = false; window.removeEventListener("keydown", onShortcutHelp); };
  }, []);

  useEffect(() => {
    const publish = (state = useEditorStore.getState()) => {
      void window.aidraw.updateEditorAdvisory({
        documentId: state.snapshot?.activeDocumentId,
        tool: state.selectedTool,
        selectedEntityIds: state.selectedEntityIds,
        zoom: state.zoom,
        viewport: state.canvasViewport,
        animation: state.canvasAnimation,
      }).catch(() => undefined);
    };
    publish();
    return useEditorStore.subscribe((state, previous) => {
      if (state.snapshot?.activeDocumentId !== previous.snapshot?.activeDocumentId || state.selectedTool !== previous.selectedTool || state.selectedEntityIds !== previous.selectedEntityIds || state.zoom !== previous.zoom || state.canvasViewport !== previous.canvasViewport || state.canvasAnimation !== previous.canvasAnimation) publish(state);
    });
  }, []);

  useEffect(() => {
    let active = true;
    const deleteActions = createIllustrationDeleteActions({ getState: useEditorStore.getState, subscribe: useEditorStore.subscribe });
    const clipboardActions = createIllustrationClipboardActions({
      getState: useEditorStore.getState,
      subscribe: useEditorStore.subscribe,
      copySelection: (ids, source) => window.aidraw.copySelection(ids, source),
      pasteClipboard: (source) => window.aidraw.pasteClipboard(source),
    });
    const onKey = (event: KeyboardEvent) => {
      if (!active || event.defaultPrevented || event.isComposing) return;
      if (globalThis.document.querySelector('[aria-modal="true"]')) return;
      if (
        event.target instanceof HTMLInputElement ||
        event.target instanceof HTMLTextAreaElement ||
        event.target instanceof HTMLSelectElement ||
        (event.target instanceof HTMLElement && event.target.isContentEditable)
      )
        return;
      const shortcutState = useEditorStore.getState();
      if (shortcutState.loading || shortcutState.initializationError || !shortcutState.snapshot?.activeDocument) return;
      const shortcutMode = shortcutState.snapshot?.activeDocument?.kind ?? "illustration";
      if (shortcutActionForEvent(shortcutState.shortcutPreferences, event, shortcutMode, "application")?.id === "toggle-inspector") {
        event.preventDefault();
        if (event.repeat) return;
        cancelInspectorResize();
        toggleInspectorAndMoveFocus();
        return;
      }
      if (event.key === "Delete" || event.key === "Backspace") {
        if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        clipboardActions.cancel();
        const state = useEditorStore.getState();
        const active = state.snapshot?.activeDocument;
        if (active?.kind === "pixel") {
          event.preventDefault();
          window.dispatchEvent(new CustomEvent("aidraw:pixel-selection-command", { detail: "delete" }));
          return;
        }
        if (active?.kind === "illustration" && state.selectedEntityIds.length) {
          event.preventDefault();
          void deleteActions.run();
        }
        return;
      }
      if (event.key === "Escape") {
        if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        deleteActions.cancel();
        clipboardActions.cancel();
        const active = useEditorStore.getState().snapshot?.activeDocument;
        if (active?.kind === "pixel") window.dispatchEvent(new CustomEvent("aidraw:pixel-selection-command", { detail: "clear" }));
        return;
      }
      if (event.altKey || event.ctrlKey === event.metaKey) return;
      if (event.shiftKey && !["s", "z"].includes(event.key.toLowerCase())) return;
      if (event.key.toLowerCase() === "s") {
        event.preventDefault();
        void useEditorStore.getState().save(event.shiftKey);
      }
      if (event.key.toLowerCase() === "o") {
        event.preventDefault();
        void useEditorStore.getState().open();
      }
      if (event.key.toLowerCase() === "z") {
        deleteActions.cancel();
        clipboardActions.cancel();
        event.preventDefault();
        void (event.shiftKey
          ? useEditorStore.getState().redo()
          : useEditorStore.getState().undo());
      }
      if (event.key.toLowerCase() === "y") {
        deleteActions.cancel();
        clipboardActions.cancel();
        event.preventDefault();
        void useEditorStore.getState().redo();
      }
      if (event.key.toLowerCase() === "c" || event.key.toLowerCase() === "x") {
        event.preventDefault();
        if (event.repeat) return;
        deleteActions.cancel();
        const state = useEditorStore.getState();
        const active = state.snapshot?.activeDocument;
        if (active?.kind === "pixel") {
          window.dispatchEvent(new CustomEvent("aidraw:pixel-selection-command", { detail: event.key.toLowerCase() === "x" ? "cut" : "copy" }));
          return;
        }
        if (!event.repeat) void clipboardActions.copy(event.key.toLowerCase() === "x");
      }
      if (event.key.toLowerCase() === "v") {
        event.preventDefault();
        if (event.repeat) return;
        deleteActions.cancel();
        clipboardActions.cancel();
        if (useEditorStore.getState().snapshot?.activeDocument?.kind === "pixel") {
          window.dispatchEvent(new CustomEvent("aidraw:pixel-selection-command", { detail: "paste" }));
          return;
        }
        if (!event.repeat) void clipboardActions.paste();
      }
      if (event.key.toLowerCase() === "a" && useEditorStore.getState().snapshot?.activeDocument?.kind === "pixel") {
        event.preventDefault();
        window.dispatchEvent(new CustomEvent("aidraw:pixel-selection-command", { detail: "select-all" }));
      }
    };
    window.addEventListener("keydown", onKey);
    return () => { active = false; window.removeEventListener("keydown", onKey); clipboardActions.dispose(); deleteActions.dispose(); };
  }, [cancelInspectorResize]);

  const title = useMemo(
    () =>
      document
        ? `${document.dirty ? "• " : ""}${document.name} — AIDraw`
        : "AIDraw",
    [document],
  );
  useEffect(() => {
    globalThis.document.title = title;
  }, [title]);

  if (loading || initializationError || !document) return <LoadingScreen error={initializationError ?? (!loading && !document ? "The workspace has no active document. Try loading it again." : undefined)} onRetry={() => void initialize()} />;
  const requestedInspectorWidth = inspectorResizePreview ?? workspaceLayoutPreferences.inspectorExpandedWidth;
  const shownInspectorWidth = workspaceLayoutPreferences.inspectorCollapsed
    ? 0
    : effectiveInspectorWidth(requestedInspectorWidth, viewportWidth);
  const maximumShownInspectorWidth = effectiveInspectorWidth(MAX_INSPECTOR_EXPANDED_WIDTH, viewportWidth);
  const shellStyle = {
    "--shell-sidebar-effective-width": `${shownInspectorWidth}px`,
  } as CSSProperties;
  return (
    <ToolOptionsProvider>
    <div className={`app-shell${workspaceLayoutPreferences.inspectorCollapsed ? " is-inspector-collapsed" : ""}`} style={shellStyle}>
      <button type="button" className="skip-to-canvas" onClick={() => globalThis.document.getElementById("aidraw-canvas")?.focus()}>Skip to canvas</button>
      <span id="aidraw-canvas-keyboard-help" className="visually-hidden">Press F1 for keyboard shortcuts. Use the focus-visible Skip to canvas control to return directly to this drawing surface.{document.kind === "pixel" && " With a pixel or tile selection, arrow keys move its contents one cell; hold Shift for ten cells. Escape cancels a pending move. Moves beyond finite canvas edges are clipped and can be undone."}{document.kind === "illustration" && " With Select active, arrow keys move selected objects one artboard unit; hold Shift for ten. Pause animation first; at a paused timeline time, a move creates or updates keyframes."}</span>
      <TopBar
        inspectorCollapsed={workspaceLayoutPreferences.inspectorCollapsed}
        onOpenShortcuts={() => setShortcutReferenceOpen(true)}
        onToggleInspector={() => {
          cancelInspectorResize();
          toggleInspectorAndMoveFocus();
        }}
        onOpenAgentActivity={() => {
          cancelInspectorResize();
          const state = useEditorStore.getState();
          state.setRightPanel("activity");
          if (state.workspaceLayoutPreferences.inspectorCollapsed) {
            state.setWorkspaceLayoutPreferences({ ...state.workspaceLayoutPreferences, inspectorCollapsed: false });
            focusActiveInspectorTab();
          }
        }}
      />
      <ContextBar document={document} compact={compactControls} />
      <ToolRail document={document} />
      <main className="canvas-workspace">
        {document.kind === "pixel" && !compactControls && <OptionsStrip label="pixel commands"><ToolOptionsSlot /></OptionsStrip>}
        {canvasDocument?.kind === "illustration" ? (
          <IllustrationCanvas key={canvasDocument.id} document={canvasDocument} />
        ) : (
          <PixelCanvas key={canvasDocument?.id} document={canvasDocument as PixelDocument} />
        )}
      </main>
      <RightSidebar
        document={document}
        collapsed={workspaceLayoutPreferences.inspectorCollapsed}
        savedWidth={workspaceLayoutPreferences.inspectorExpandedWidth}
        effectiveWidth={shownInspectorWidth}
        maximumEffectiveWidth={maximumShownInspectorWidth}
        onResizePreview={setInspectorResizePreview}
        onResizeCancel={cancelInspectorResize}
        onResizeCommit={(inspectorExpandedWidth) => {
          const state = useEditorStore.getState();
          state.setWorkspaceLayoutPreferences({
            ...state.workspaceLayoutPreferences,
            inspectorExpandedWidth,
          });
        }}
        onResetLayout={() => {
          cancelInspectorResize();
          const state = useEditorStore.getState();
          state.setWorkspaceLayoutPreferences(resetInspectorLayoutPreferences(state.workspaceLayoutPreferences));
        }}
      />
      <StatusBar document={document} />
      {shortcutReferenceOpen && <ShortcutReferenceDialog
        mode={document.kind === "illustration" ? "illustration" : "pixel"}
        preferences={shortcutPreferences}
        onChange={setShortcutPreferences}
        onClose={() => setShortcutReferenceOpen(false)}
      />}
      {toast && (
        <div className={`toast ${toast.tone}`} role="status">
          {toast.message}
        </div>
      )}
    </div>
    </ToolOptionsProvider>
  );
}
