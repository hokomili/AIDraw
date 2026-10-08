import { EDITOR_CONTENT_VIEWPORT, EDITOR_DENSITY } from './editor-layout';

export const MIN_INSPECTOR_EXPANDED_WIDTH = 260;
export const MAX_INSPECTOR_EXPANDED_WIDTH = 520;
export const INSPECTOR_RESIZE_KEYBOARD_STEP = 8;
export const INSPECTOR_RESIZE_KEYBOARD_LARGE_STEP = 32;

export type InspectorPanel = 'layers' | 'assets' | 'animation' | 'activity';

export interface WorkspaceLayoutPreferences {
  inspectorCollapsed: boolean;
  inspectorExpandedWidth: number;
  mapSetupExpanded: boolean;
  inspectorPanel: InspectorPanel;
  /** Legacy values omit this field and keep named color cycles expanded. */
  paletteCyclesExpanded?: boolean;
  /** Explicit tileset setup choices include the current cycle choice too. */
  tilesetSetupExpanded?: boolean;
  /** Legacy values keep illustration guides and snapping expanded until explicitly chosen. */
  illustrationGuidesExpanded?: boolean;
  /** Legacy values keep illustration layer filters expanded until explicitly chosen. */
  illustrationLayerFiltersExpanded?: boolean;
  /** Legacy values keep illustration object filters expanded until explicitly chosen. */
  illustrationObjectFiltersExpanded?: boolean;
  /** Legacy values keep text styling expanded until explicitly chosen. */
  illustrationTextStyleExpanded?: boolean;
  /** Legacy values keep object shadow controls expanded until explicitly chosen. */
  illustrationShadowExpanded?: boolean;
  /** Legacy values keep map-object properties expanded until explicitly chosen. */
  mapObjectPropertiesExpanded?: boolean;
}

export const DEFAULT_WORKSPACE_LAYOUT_PREFERENCES: Readonly<WorkspaceLayoutPreferences> = Object.freeze({
  inspectorCollapsed: false,
  inspectorExpandedWidth: EDITOR_DENSITY.sidebarWidth,
  mapSetupExpanded: false,
  inspectorPanel: 'layers',
});

export const MINIMUM_EDITOR_CANVAS_WIDTH = EDITOR_CONTENT_VIEWPORT.minimumWidth
  - EDITOR_DENSITY.toolRailWidth
  - EDITOR_DENSITY.compactSidebarWidth;

const WORKSPACE_LAYOUT_PREFERENCE_KEYS = new Set(['inspectorCollapsed', 'inspectorExpandedWidth', 'mapSetupExpanded', 'inspectorPanel', 'paletteCyclesExpanded', 'tilesetSetupExpanded', 'illustrationGuidesExpanded', 'illustrationLayerFiltersExpanded', 'illustrationObjectFiltersExpanded', 'illustrationTextStyleExpanded', 'illustrationShadowExpanded', 'mapObjectPropertiesExpanded']);
const INSPECTOR_PANELS = new Set<string>(['layers', 'assets', 'animation', 'activity']);

/** Strictly admit one complete renderer-independent human workspace layout value. */
export function parseWorkspaceLayoutPreferences(value: unknown): WorkspaceLayoutPreferences {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid workspace layout preferences.');
  const source = value as Record<string, unknown>;
  const keys = Object.keys(source);
  const hasCycleChoice = keys.includes('paletteCyclesExpanded');
  const hasTilesetChoice = keys.includes('tilesetSetupExpanded');
  const hasGuidesChoice = keys.includes('illustrationGuidesExpanded');
  const hasLayerFiltersChoice = keys.includes('illustrationLayerFiltersExpanded');
  const hasObjectFiltersChoice = keys.includes('illustrationObjectFiltersExpanded');
  const hasTextStyleChoice = keys.includes('illustrationTextStyleExpanded');
  const hasShadowChoice = keys.includes('illustrationShadowExpanded');
  const hasMapObjectPropertiesChoice = keys.includes('mapObjectPropertiesExpanded');
  if (keys.length !== (hasMapObjectPropertiesChoice ? 12 : hasShadowChoice ? 11 : hasTextStyleChoice ? 10 : hasObjectFiltersChoice ? 9 : hasLayerFiltersChoice ? 8 : hasGuidesChoice ? 7 : hasTilesetChoice ? 6 : hasCycleChoice ? 5 : 4)
    || keys.some((key) => !WORKSPACE_LAYOUT_PREFERENCE_KEYS.has(key))
    || (hasTilesetChoice && (!hasCycleChoice || typeof source.tilesetSetupExpanded !== 'boolean'))
    || (hasGuidesChoice && (!hasTilesetChoice || typeof source.illustrationGuidesExpanded !== 'boolean'))
    || (hasLayerFiltersChoice && (!hasGuidesChoice || typeof source.illustrationLayerFiltersExpanded !== 'boolean'))
    || (hasObjectFiltersChoice && (!hasLayerFiltersChoice || typeof source.illustrationObjectFiltersExpanded !== 'boolean'))
    || (hasTextStyleChoice && (!hasObjectFiltersChoice || typeof source.illustrationTextStyleExpanded !== 'boolean'))
    || (hasShadowChoice && (!hasTextStyleChoice || typeof source.illustrationShadowExpanded !== 'boolean'))
    || (hasMapObjectPropertiesChoice && (!hasShadowChoice || typeof source.mapObjectPropertiesExpanded !== 'boolean'))
    || (hasCycleChoice && typeof source.paletteCyclesExpanded !== 'boolean')
    || typeof source.inspectorCollapsed !== 'boolean'
    || typeof source.mapSetupExpanded !== 'boolean'
    || typeof source.inspectorPanel !== 'string' || !INSPECTOR_PANELS.has(source.inspectorPanel)
    || !Number.isInteger(source.inspectorExpandedWidth)
    || (source.inspectorExpandedWidth as number) < MIN_INSPECTOR_EXPANDED_WIDTH
    || (source.inspectorExpandedWidth as number) > MAX_INSPECTOR_EXPANDED_WIDTH) {
    throw new Error('Invalid workspace layout preferences.');
  }
  return {
    inspectorCollapsed: source.inspectorCollapsed,
    inspectorExpandedWidth: source.inspectorExpandedWidth as number,
    mapSetupExpanded: source.mapSetupExpanded,
    inspectorPanel: source.inspectorPanel as InspectorPanel,
    ...(hasCycleChoice ? { paletteCyclesExpanded: source.paletteCyclesExpanded as boolean } : {}),
    ...(hasTilesetChoice ? { tilesetSetupExpanded: source.tilesetSetupExpanded as boolean } : {}),
    ...(hasGuidesChoice ? { illustrationGuidesExpanded: source.illustrationGuidesExpanded as boolean } : {}),
    ...(hasLayerFiltersChoice ? { illustrationLayerFiltersExpanded: source.illustrationLayerFiltersExpanded as boolean } : {}),
    ...(hasObjectFiltersChoice ? { illustrationObjectFiltersExpanded: source.illustrationObjectFiltersExpanded as boolean } : {}),
    ...(hasTextStyleChoice ? { illustrationTextStyleExpanded: source.illustrationTextStyleExpanded as boolean } : {}),
    ...(hasShadowChoice ? { illustrationShadowExpanded: source.illustrationShadowExpanded as boolean } : {}),
    ...(hasMapObjectPropertiesChoice ? { mapObjectPropertiesExpanded: source.mapObjectPropertiesExpanded as boolean } : {}),
  };
}

/** A legacy layout intent cannot erase an already chosen cycle disclosure. */
export function preservePaletteCycleDisclosurePreference(
  preferences: WorkspaceLayoutPreferences,
  current: WorkspaceLayoutPreferences,
): WorkspaceLayoutPreferences {
  return preferences.paletteCyclesExpanded === undefined && typeof current.paletteCyclesExpanded === 'boolean'
    ? { ...preferences, paletteCyclesExpanded: current.paletteCyclesExpanded }
    : preferences;
}

/** Legacy layout intents cannot erase any already chosen disclosure. */
export function preserveWorkspaceDisclosurePreferences(
  preferences: WorkspaceLayoutPreferences,
  current: WorkspaceLayoutPreferences,
): WorkspaceLayoutPreferences {
  const withCycles = preservePaletteCycleDisclosurePreference(preferences, current);
  const withTileset = withCycles.tilesetSetupExpanded === undefined && typeof current.tilesetSetupExpanded === 'boolean'
    ? { ...withCycles, tilesetSetupExpanded: current.tilesetSetupExpanded }
    : withCycles;
  const withGuides = withTileset.illustrationGuidesExpanded === undefined && typeof current.illustrationGuidesExpanded === 'boolean'
    ? { ...withTileset, illustrationGuidesExpanded: current.illustrationGuidesExpanded }
    : withTileset;
  const withLayerFilters = withGuides.illustrationLayerFiltersExpanded === undefined && typeof current.illustrationLayerFiltersExpanded === 'boolean'
    ? { ...withGuides, illustrationLayerFiltersExpanded: current.illustrationLayerFiltersExpanded }
    : withGuides;
  const withObjectFilters = withLayerFilters.illustrationObjectFiltersExpanded === undefined && typeof current.illustrationObjectFiltersExpanded === 'boolean'
    ? { ...withLayerFilters, illustrationObjectFiltersExpanded: current.illustrationObjectFiltersExpanded }
    : withLayerFilters;
  const withTextStyle = withObjectFilters.illustrationTextStyleExpanded === undefined && typeof current.illustrationTextStyleExpanded === 'boolean'
    ? { ...withObjectFilters, illustrationTextStyleExpanded: current.illustrationTextStyleExpanded }
    : withObjectFilters;
  const withShadow = withTextStyle.illustrationShadowExpanded === undefined && typeof current.illustrationShadowExpanded === 'boolean'
    ? { ...withTextStyle, illustrationShadowExpanded: current.illustrationShadowExpanded }
    : withTextStyle;
  return withShadow.mapObjectPropertiesExpanded === undefined && typeof current.mapObjectPropertiesExpanded === 'boolean'
    ? { ...withShadow, mapObjectPropertiesExpanded: current.mapObjectPropertiesExpanded }
    : withShadow;
}

export function clampInspectorExpandedWidth(value: number): number {
  const finite = Number.isFinite(value) ? Math.round(value) : DEFAULT_WORKSPACE_LAYOUT_PREFERENCES.inspectorExpandedWidth;
  return Math.max(MIN_INSPECTOR_EXPANDED_WIDTH, Math.min(MAX_INSPECTOR_EXPANDED_WIDTH, finite));
}

export function resetInspectorLayoutPreferences(
  preferences: WorkspaceLayoutPreferences,
): WorkspaceLayoutPreferences {
  return {
    ...preferences,
    inspectorCollapsed: DEFAULT_WORKSPACE_LAYOUT_PREFERENCES.inspectorCollapsed,
    inspectorExpandedWidth: DEFAULT_WORKSPACE_LAYOUT_PREFERENCES.inspectorExpandedWidth,
  };
}

/**
 * Compute the presentation-only inspector width. Compact clamping never mutates
 * the wider durable preference that will be restored in a roomier viewport.
 */
export function effectiveInspectorWidth(savedWidth: number, viewportWidth: number): number {
  const admittedSavedWidth = clampInspectorExpandedWidth(savedWidth);
  const admittedViewportWidth = Number.isFinite(viewportWidth) ? Math.max(0, Math.floor(viewportWidth)) : EDITOR_CONTENT_VIEWPORT.defaultWidth;
  const canvasPreservingMaximum = Math.max(0, admittedViewportWidth - EDITOR_DENSITY.toolRailWidth - MINIMUM_EDITOR_CANVAS_WIDTH);
  const presentationMaximum = admittedViewportWidth <= EDITOR_CONTENT_VIEWPORT.compactBreakpointWidth
    ? Math.min(EDITOR_DENSITY.compactSidebarWidth, canvasPreservingMaximum)
    : canvasPreservingMaximum;
  return Math.min(admittedSavedWidth, presentationMaximum);
}

/** The inspector's left edge moves opposite its width. */
export function inspectorWidthAfterPointerMove(
  startWidth: number,
  startClientX: number,
  currentClientX: number,
  maximumEffectiveWidth = MAX_INSPECTOR_EXPANDED_WIDTH,
): number {
  const maximum = clampInspectorExpandedWidth(maximumEffectiveWidth);
  return Math.min(maximum, clampInspectorExpandedWidth(startWidth + startClientX - currentClientX));
}

export function inspectorWidthAfterKeyboardMove(
  currentWidth: number,
  key: string,
  shiftKey = false,
  maximumEffectiveWidth = MAX_INSPECTOR_EXPANDED_WIDTH,
): number | undefined {
  const maximum = clampInspectorExpandedWidth(maximumEffectiveWidth);
  if (key === 'Home') return MIN_INSPECTOR_EXPANDED_WIDTH;
  if (key === 'End') return maximum;
  const step = shiftKey ? INSPECTOR_RESIZE_KEYBOARD_LARGE_STEP : INSPECTOR_RESIZE_KEYBOARD_STEP;
  if (key === 'ArrowLeft') return Math.min(maximum, clampInspectorExpandedWidth(currentWidth + step));
  if (key === 'ArrowRight') return Math.min(maximum, clampInspectorExpandedWidth(currentWidth - step));
  return undefined;
}

export function inspectorToggleShortcutRequested(
  event: Pick<KeyboardEvent, 'key' | 'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey'>,
): boolean {
  return !event.altKey
    && event.shiftKey
    && (event.ctrlKey || event.metaKey)
    && event.key.toLowerCase() === 'i';
}
