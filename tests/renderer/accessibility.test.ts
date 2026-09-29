import { readFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';

describe('editor accessibility baseline', () => {
  it('retains keyboard, motion, contrast, and live-status affordances', async () => {
    const [app, styles, focusReturn] = await Promise.all([
      readFile(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8'),
      readFile(new URL('../../src/renderer/styles.css', import.meta.url), 'utf8'),
      readFile(new URL('../../src/renderer/use-dialog-focus-return.ts', import.meta.url), 'utf8'),
    ]);
    expect(styles).toContain('@media (prefers-reduced-motion: reduce)');
    expect(styles).toContain('@media (prefers-contrast: more)');
    expect(styles).toContain('@media (forced-colors: active)');
    expect(styles).toMatch(/:focus-visible/);
    expect(app).toContain('role="tablist"');
    expect(app).toContain('aria-haspopup="menu"');
    expect(app).toContain('aria-haspopup="dialog"');
    expect(app).toContain('role="tabpanel"');
    expect(app).toContain('aria-selected={visiblePanel ===');
    expect(app).toContain('aria-label="Canvas zoom"');
    expect(app).toContain('aria-label="Stop all agents working on this document"');
    expect(app).toContain('aria-label="Open agent activity"');
    expect(app).toContain('aria-live="polite"');
    expect(app).toContain('aria-modal="true"');
    expect(app).toContain('aria-describedby={description ? descriptionId : undefined}');
    expect(app).toContain('useDialogFocusReturn(surfaceRef)');
    expect(focusReturn).toContain('opener?.isConnected');
    expect(focusReturn).toContain('target.focus({ preventScroll: true })');
    expect(app).toContain('event.key !== "Tab"');
    expect(app).not.toMatch(/\bwindow\.(?:prompt|confirm|alert)\s*\(/);
  });

  it('keeps both drawing surfaces focusable and named', async () => {
    const [illustration, pixel] = await Promise.all([
      readFile(new URL('../../src/renderer/canvas/IllustrationCanvas.tsx', import.meta.url), 'utf8'),
      readFile(new URL('../../src/renderer/canvas/PixelCanvas.tsx', import.meta.url), 'utf8'),
    ]);
    for (const source of [illustration, pixel]) {
      expect(source).toContain('role="application"');
      expect(source).toContain('tabIndex={0}');
      expect(source).toMatch(/aria-label={`(?:Illustration|Pixel-art) canvas/);
    }
  });

  it('keeps MCP onboarding stable, no-secret, and free of credential controls', async () => {
    const [app, main, runtime, styles] = await Promise.all([
      readFile(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8'),
      readFile(new URL('../../src/main/main.ts', import.meta.url), 'utf8'),
      readFile(new URL('../../src/main/engine-runtime.ts', import.meta.url), 'utf8'),
      readFile(new URL('../../src/renderer/styles.css', import.meta.url), 'utf8'),
    ]);
    expect(app).toContain('Stable stdio configuration');
    expect(app).toContain('Keep this configuration across AIDraw restarts.');
    expect(app).toContain('no URL, bearer, password, or per-launch value is stored in the client');
    expect(app).not.toContain('await window.aidraw.getMcpConnection()');
    expect(app).not.toContain('className="connection-card"');
    expect(app).not.toMatch(/Rotate credential|Revoke access|credential-lifecycle/);
    expect(styles).not.toContain('.credential-lifecycle');
    expect(main).toContain("handle(IPC.mcpConnection");
    expect(main).toContain("lifetime: 'engine-process'");
    expect(runtime).toContain('const token = createEphemeralMcpAuthority()');
    expect(runtime).toContain('await publishMcpEngineRunState');
    expect(runtime).not.toMatch(/rotateMcpCredential|revokeMcpAccess|secureStorage/);
  });
});

const app = readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('App.tsx', app, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
function control(component: string, className: string, attribute: string, context: Record<string, unknown>) {
  const panel = parsed.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === component)!;
  let expression: string | undefined;
  const visit = (node: ts.Node) => {
    if (ts.isJsxOpeningElement(node) && node.tagName.getText(parsed) === 'button' && node.getText(parsed).includes(`className="${className}"`)) {
      const attr = node.attributes.properties.find((entry) => ts.isJsxAttribute(entry) && entry.name.getText(parsed) === attribute) as ts.JsxAttribute | undefined;
      if (attr?.initializer && ts.isJsxExpression(attr.initializer)) expression = attr.initializer.expression?.getText(parsed);
    }
    ts.forEachChild(node, visit);
  }; visit(panel);
  return expression === undefined ? undefined : runInNewContext(ts.transpileModule(`(${expression})`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, context);
}
describe('outliner programmatic state', () => {
  it('reflects selected and unselected illustration layers and multi-selected objects', () => {
    const context = { selected: 'layer', id: 'layer', selectedObjects: ['one', 'two'], object: { id: 'two' } };
    expect(control('IllustrationLayers', 'layer-main', 'aria-pressed', context)).toBe(true);
    expect(control('IllustrationLayers', 'layer-main', 'aria-pressed', { ...context, id: 'other' })).toBe(false);
    expect(control('IllustrationLayers', 'object-main', 'aria-pressed', context)).toBe(true);
    expect(control('IllustrationLayers', 'object-main', 'aria-pressed', { ...context, object: { id: 'three' } })).toBe(false);
  });
  it('reflects the selected sprite/map layer including a selected child object', () => {
    const context = { selectedLayer: { id: 'layer' }, layer: { id: 'layer' } };
    expect(control('PixelLayers', 'layer-main', 'aria-pressed', context)).toBe(true);
    expect(control('PixelLayers', 'layer-main', 'aria-pressed', { ...context, layer: { id: 'other' } })).toBe(false);
  });
  it('exposes actual object-group expansion and holds filter-forced expansion', () => {
    const toggleCollapsed = vi.fn(); const context = { isGroup: true, isCollapsed: true, normalizedQuery: '', object: { id: 'group', name: 'Units' }, toggleCollapsed };
    expect(control('IllustrationLayers', 'tree-toggle', 'aria-expanded', context)).toBe(false);
    expect(control('IllustrationLayers', 'tree-toggle', 'aria-expanded', { ...context, isCollapsed: false })).toBe(true);
    expect(control('IllustrationLayers', 'tree-toggle', 'aria-expanded', { ...context, isGroup: false })).toBeUndefined();
    const filtered = { ...context, normalizedQuery: 'unit' };
    expect(control('IllustrationLayers', 'tree-toggle', 'aria-expanded', filtered)).toBe(true);
    expect(control('IllustrationLayers', 'tree-toggle', 'disabled', filtered)).toBe(true);
    expect(control('IllustrationLayers', 'tree-toggle', 'aria-label', filtered)).toContain('filter');
    control('IllustrationLayers', 'tree-toggle', 'onClick', filtered)(); expect(toggleCollapsed).not.toHaveBeenCalled();
    control('IllustrationLayers', 'tree-toggle', 'onClick', context)(); expect(toggleCollapsed).toHaveBeenCalledExactlyOnceWith('group');
  });
  it('exposes actual illustration layer expansion without assigning expansion to paint leaves', () => {
    const toggleCollapsed = vi.fn(); const context = { layer: { id: 'group', name: 'Units', type: 'group' }, collapsedIds: new Set(['group']), normalizedQuery: '', toggleCollapsed };
    expect(control('IllustrationLayers', 'tree-toggle layer-tree-toggle', 'aria-expanded', context)).toBe(false);
    expect(control('IllustrationLayers', 'tree-toggle layer-tree-toggle', 'aria-expanded', { ...context, layer: { ...context.layer, type: 'paint' } })).toBeUndefined();
    const filtered = { ...context, normalizedQuery: 'unit' };
    expect(control('IllustrationLayers', 'tree-toggle layer-tree-toggle', 'aria-expanded', filtered)).toBe(true);
    expect(control('IllustrationLayers', 'tree-toggle layer-tree-toggle', 'disabled', filtered)).toBe(true);
    control('IllustrationLayers', 'tree-toggle layer-tree-toggle', 'onClick', filtered)(); expect(toggleCollapsed).not.toHaveBeenCalled();
    control('IllustrationLayers', 'tree-toggle layer-tree-toggle', 'onClick', context)(); expect(toggleCollapsed).toHaveBeenCalledExactlyOnceWith('group');
  });
  it('names and exposes pixel group expansion independently of selection', () => {
    const context = { layer: { id: 'group', name: 'Units' }, collapsedLayerIds: new Set(['group']) };
    expect(control('PixelLayers', 'layer-collapse', 'aria-expanded', context)).toBe(false);
    expect(control('PixelLayers', 'layer-collapse', 'aria-label', context)).toBe('Expand Units');
    expect(control('PixelLayers', 'layer-collapse', 'aria-expanded', { ...context, collapsedLayerIds: new Set() })).toBe(true);
    expect(control('PixelLayers', 'layer-collapse', 'aria-label', { ...context, collapsedLayerIds: new Set() })).toBe('Collapse Units');
  });
});
