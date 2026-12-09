import { Children, createElement, isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { TilemapStorageChoice } from '../../src/renderer/components/PixelProjectSizing';

function descendantElements(node: ReactNode): ReactElement[] {
  if (!isValidElement(node)) return [];
  const element = node as ReactElement<{ children?: ReactNode }>;
  return [element, ...Children.toArray(element.props.children).flatMap(descendantElements)];
}

describe('existing map storage mode presentation', () => {
  it('renders finite and sparse-infinite as explicit native alternatives with exact current geometry', () => {
    const finite = renderToStaticMarkup(createElement(TilemapStorageChoice, {
      context: 'existing',
      infinite: false,
      width: 1_048_576,
      height: 98_765,
      tileWidth: 1_024,
      tileHeight: 513,
      orientation: 'isometric',
      onChange: () => undefined,
    }));
    expect(finite).toContain('class="tilemap-storage-choice map-geometry-storage-choice"');
    expect(finite).toContain('<legend>Map storage and view mode</legend>');
    expect(finite).toMatch(/aria-label="Use finite map mode"[^>]*name="existing-map-storage" checked=""/u);
    expect(finite).toContain('aria-label="Use sparse infinite map mode"');
    expect(finite).toContain('aria-describedby="existing-map-storage-finite-description existing-map-storage-geometry-review"');
    expect(finite).toContain('aria-describedby="existing-map-storage-infinite-description existing-map-storage-geometry-review"');
    expect(finite).toContain('id="existing-map-storage-finite-description"');
    expect(finite).toContain('id="existing-map-storage-infinite-description"');
    expect(finite).toContain('id="existing-map-storage-geometry-review"');
    expect(finite).toMatch(/<strong>Finite map<\/strong><small[^>]*>1048576 × 98765 current cells form the complete addressed map\. Painting stays inside these bounds\.<\/small>/u);
    expect(finite).toMatch(/<strong>Sparse infinite map<\/strong><small[^>]*>The 1048576 × 98765 current extent remains the initial view; painted regions beyond it use 32 × 32 chunks\.<\/small>/u);
    expect(finite).toContain('<strong>Current map geometry</strong><span>Isometric · 1048576 × 98765 current cells · 1024 × 513 px tiles</span>');
    expect(finite.match(/>Selected<\/span>/gu)).toHaveLength(1);
    expect(finite.match(/>Available<\/span>/gu)).toHaveLength(1);

    const sparse = renderToStaticMarkup(createElement(TilemapStorageChoice, {
      context: 'existing',
      infinite: true,
      width: 32,
      height: 24,
      tileWidth: 16,
      tileHeight: 8,
      orientation: 'orthogonal',
      onChange: () => undefined,
    }));
    expect(sparse).toMatch(/aria-label="Use sparse infinite map mode"[^>]*name="existing-map-storage" checked=""/u);
    expect(sparse).toContain('Orthogonal · 32 × 24 current cells · 16 × 8 px tiles');
  });

  it('routes each exact boolean without mutating the observed geometry', () => {
    const geometry = Object.freeze({ width: 640, height: 360, tileWidth: 32, tileHeight: 16, orientation: 'orthogonal' as const });
    const events: boolean[] = [];
    const tree = TilemapStorageChoice({
      context: 'existing',
      infinite: false,
      ...geometry,
      onChange: (infinite) => events.push(infinite),
    });
    const radios = descendantElements(tree).filter((element) => element.type === 'input') as Array<ReactElement<Record<string, unknown>>>;
    expect(radios.map((radio) => radio.props.name)).toEqual(['existing-map-storage', 'existing-map-storage']);
    expect(radios.map((radio) => radio.props.checked)).toEqual([true, false]);
    expect(radios.map((radio) => radio.props['aria-label'])).toEqual(['Use finite map mode', 'Use sparse infinite map mode']);
    (radios[1]?.props.onChange as () => void)();
    (radios[0]?.props.onChange as () => void)();
    expect(events).toEqual([true, false]);
    expect(geometry).toEqual({ width: 640, height: 360, tileWidth: 32, tileHeight: 16, orientation: 'orthogonal' });
  });
});
