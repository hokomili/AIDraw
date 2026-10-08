import {
  DEFAULT_WORKSPACE_LAYOUT_PREFERENCES,
  parseWorkspaceLayoutPreferences,
  preserveWorkspaceDisclosurePreferences,
  type WorkspaceLayoutPreferences,
} from '../common/workspace-layout';
import { readBoundedRegularFile } from './bounded-file-read';
import { replacePrivateJsonFile, type PrivateJsonFileReplacer } from './private-json-file';

export const MAX_WORKSPACE_LAYOUT_PREFERENCE_FILE_BYTES = 2_048;
export const INVALID_WORKSPACE_LAYOUT_PREFERENCE_WARNING = 'Workspace layout preferences were invalid and were ignored; the default workspace layout is active. Change the workspace layout to replace the invalid local file.';

interface PersistedWorkspaceLayoutPreferences {
  version: 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11;
  preferences: WorkspaceLayoutPreferences;
}

const PERSISTED_WORKSPACE_LAYOUT_PREFERENCE_KEYS = new Set(['version', 'preferences']);

export interface WorkspaceLayoutPreferenceStoreOptions {
  /** Narrow deterministic seam for atomic replacement and ordering coverage. */
  replaceFile?: PrivateJsonFileReplacer;
}

export interface WorkspaceLayoutPreferenceBootstrap {
  preferences: WorkspaceLayoutPreferences;
  warning?: string;
}

function defaults(): WorkspaceLayoutPreferences {
  return { ...DEFAULT_WORKSPACE_LAYOUT_PREFERENCES };
}

function parseVersionOnePreferences(value: unknown): WorkspaceLayoutPreferences {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid workspace layout preference file.');
  const source = value as Record<string, unknown>;
  const keys = Object.keys(source);
  if (keys.length !== 2
    || !keys.includes('inspectorCollapsed')
    || !keys.includes('inspectorExpandedWidth')
    || typeof source.inspectorCollapsed !== 'boolean'
    || !Number.isInteger(source.inspectorExpandedWidth)) {
    throw new Error('Invalid workspace layout preference file.');
  }
  return parseWorkspaceLayoutPreferences({
    inspectorCollapsed: source.inspectorCollapsed,
    inspectorExpandedWidth: source.inspectorExpandedWidth,
    mapSetupExpanded: DEFAULT_WORKSPACE_LAYOUT_PREFERENCES.mapSetupExpanded,
    inspectorPanel: DEFAULT_WORKSPACE_LAYOUT_PREFERENCES.inspectorPanel,
  });
}

function parseVersionTwoPreferences(value: unknown): WorkspaceLayoutPreferences {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid workspace layout preference file.');
  const source = value as Record<string, unknown>; const keys = Object.keys(source);
  if (keys.length !== 3 || keys.some((key) => !['inspectorCollapsed', 'inspectorExpandedWidth', 'mapSetupExpanded'].includes(key))) throw new Error('Invalid workspace layout preference file.');
  return parseWorkspaceLayoutPreferences({ ...source, inspectorPanel: DEFAULT_WORKSPACE_LAYOUT_PREFERENCES.inspectorPanel });
}

function parsePersisted(value: unknown): WorkspaceLayoutPreferences {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid workspace layout preference file.');
  const source = value as Record<string, unknown>;
  const keys = Object.keys(source);
  if (keys.length !== PERSISTED_WORKSPACE_LAYOUT_PREFERENCE_KEYS.size
    || keys.some((key) => !PERSISTED_WORKSPACE_LAYOUT_PREFERENCE_KEYS.has(key))) {
    throw new Error('Invalid workspace layout preference file.');
  }
  if (source.version === 1) return parseVersionOnePreferences(source.preferences);
  if (source.version === 2) return parseVersionTwoPreferences(source.preferences);
  if (source.version === 3) {
    const preferences = parseWorkspaceLayoutPreferences(source.preferences);
    if (preferences.paletteCyclesExpanded !== undefined) throw new Error('Invalid workspace layout preference file.');
    return preferences;
  }
  if (source.version === 4) {
    const preferences = parseWorkspaceLayoutPreferences(source.preferences);
    if (preferences.paletteCyclesExpanded === undefined || preferences.tilesetSetupExpanded !== undefined) throw new Error('Invalid workspace layout preference file.');
    return preferences;
  }
  if (source.version === 5) {
    const preferences = parseWorkspaceLayoutPreferences(source.preferences);
    if (preferences.tilesetSetupExpanded === undefined || preferences.illustrationGuidesExpanded !== undefined) throw new Error('Invalid workspace layout preference file.');
    return preferences;
  }
  if (source.version === 6) {
    const preferences = parseWorkspaceLayoutPreferences(source.preferences);
    if (preferences.illustrationGuidesExpanded === undefined || preferences.illustrationLayerFiltersExpanded !== undefined) throw new Error('Invalid workspace layout preference file.');
    return preferences;
  }
  if (source.version === 7) {
    const preferences = parseWorkspaceLayoutPreferences(source.preferences);
    if (preferences.illustrationLayerFiltersExpanded === undefined || preferences.illustrationObjectFiltersExpanded !== undefined) throw new Error('Invalid workspace layout preference file.');
    return preferences;
  }
  if (source.version === 8) {
    const preferences = parseWorkspaceLayoutPreferences(source.preferences);
    if (preferences.illustrationObjectFiltersExpanded === undefined || preferences.illustrationTextStyleExpanded !== undefined) throw new Error('Invalid workspace layout preference file.');
    return preferences;
  }
  if (source.version === 9) {
    const preferences = parseWorkspaceLayoutPreferences(source.preferences);
    if (preferences.illustrationTextStyleExpanded === undefined || preferences.illustrationShadowExpanded !== undefined) throw new Error('Invalid workspace layout preference file.');
    return preferences;
  }
  if (source.version === 10) {
    const preferences = parseWorkspaceLayoutPreferences(source.preferences);
    if (preferences.illustrationShadowExpanded === undefined || preferences.mapObjectPropertiesExpanded !== undefined) throw new Error('Invalid workspace layout preference file.');
    return preferences;
  }
  if (source.version === 11) {
    const preferences = parseWorkspaceLayoutPreferences(source.preferences);
    if (preferences.mapObjectPropertiesExpanded === undefined) throw new Error('Invalid workspace layout preference file.');
    return preferences;
  }
  throw new Error('Invalid workspace layout preference file.');
}

/** Main-owned process-serial persistence for human-local editor layout preferences. */
export class WorkspaceLayoutPreferenceStore {
  private preferences = defaults();
  private loaded = false;
  private pendingWarning?: string;
  private requestQueue: Promise<void> = Promise.resolve();

  constructor(
    private readonly filePath: string,
    private readonly options: WorkspaceLayoutPreferenceStoreOptions = {},
  ) {}

  initialize(): Promise<void> {
    return this.exclusive(() => this.loadOnce());
  }

  bootstrap(): Promise<WorkspaceLayoutPreferenceBootstrap> {
    return this.exclusive(async () => {
      await this.loadOnce();
      const warning = this.pendingWarning;
      this.pendingWarning = undefined;
      return {
        preferences: structuredClone(this.preferences),
        ...(warning ? { warning } : {}),
      };
    });
  }

  save(value: unknown): Promise<WorkspaceLayoutPreferences> {
    return this.exclusive(async () => {
      await this.loadOnce();
      const preferences = preserveWorkspaceDisclosurePreferences(parseWorkspaceLayoutPreferences(value), this.preferences);
      const persisted: PersistedWorkspaceLayoutPreferences = { version: preferences.mapObjectPropertiesExpanded === undefined ? preferences.illustrationShadowExpanded === undefined ? preferences.illustrationTextStyleExpanded === undefined ? preferences.illustrationObjectFiltersExpanded === undefined ? preferences.illustrationLayerFiltersExpanded === undefined ? preferences.illustrationGuidesExpanded === undefined ? preferences.tilesetSetupExpanded === undefined ? preferences.paletteCyclesExpanded === undefined ? 3 : 4 : 5 : 6 : 7 : 8 : 9 : 10 : 11, preferences };
      await replacePrivateJsonFile(this.filePath, persisted, this.options.replaceFile);
      this.preferences = preferences;
      return structuredClone(preferences);
    });
  }

  async flush(): Promise<void> {
    await this.requestQueue;
  }

  private async loadOnce(): Promise<void> {
    if (this.loaded) return;
    this.loaded = true;
    try {
      const bytes = await readBoundedRegularFile(this.filePath, {
        maxBytes: MAX_WORKSPACE_LAYOUT_PREFERENCE_FILE_BYTES,
        notFileMessage: 'Workspace layout preference path is not a regular file.',
        tooLargeMessage: 'Workspace layout preference file exceeds its safety limit.',
        changedMessage: 'Workspace layout preference file changed while it was being read.',
      });
      this.preferences = parsePersisted(JSON.parse(bytes.toString('utf8')));
    } catch (error) {
      this.preferences = defaults();
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') this.pendingWarning = INVALID_WORKSPACE_LAYOUT_PREFERENCE_WARNING;
    }
  }

  private exclusive<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.requestQueue.then(operation, operation);
    this.requestQueue = result.then(() => undefined, () => undefined);
    return result;
  }
}
