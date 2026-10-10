import { useEffect, useLayoutEffect, useRef, useState, type FocusEventHandler, type ReactNode } from 'react';
import { tilesetHasLocalId, type PixelDocument, type PixelSprite, type PixelTileset } from '@aidraw/core';
import { Check, X } from 'lucide-react';
import {
  TILE_TRANSFORM_CHOICES,
  tileTransformChoiceAllowed,
  tileTransformChoiceId,
  tileTransformFlagsAllowed,
  tileTransformPreviewGeometry,
  type TileTransformChoice,
  type TileTransformFlags,
} from '../../common/tile-transform-options';
import { tilesetTileSourceRect } from '../../common/tile-animation';
import { drawSpriteRegionThumbnail } from '../canvas/pixel-bitmap';
import { paletteNavigationIndex } from '../palette-navigation';

const TILE_TRANSFORM_PREVIEW_SIDE = 32;

export function TileTransformChoiceControl({ choice, active, disabled, preview, onSelect, onFocus, onBlur, buttonRef, tabIndex }: {
  choice: TileTransformChoice;
  active: boolean;
  disabled: boolean;
  preview?: ReactNode;
  onSelect: (value: TileTransformFlags) => void;
  onFocus?: FocusEventHandler<HTMLButtonElement>;
  onBlur?: FocusEventHandler<HTMLButtonElement>;
  buttonRef?: (element: HTMLButtonElement | null) => void;
  tabIndex?: number;
}) {
  const visibleState = active
    ? disabled ? 'Selected · unavailable' : 'Selected'
    : disabled ? 'Unavailable' : 'Available';
  const accessibleState = disabled
    ? 'Unavailable under this tileset’s capabilities.'
    : 'Available under this tileset’s capabilities.';
  return <button
    ref={buttonRef}
    type="button"
    className={[active ? 'is-active' : '', disabled ? 'is-disabled' : ''].filter(Boolean).join(' ')}
    disabled={disabled}
    onFocus={onFocus}
    onBlur={onBlur}
    aria-pressed={active}
    aria-label={`Use ${choice.label.toLocaleLowerCase()} tile transform. ${accessibleState}${active ? ' Currently selected.' : ''}`}
    title={`${choice.label} · ${accessibleState}`}
    onClick={() => onSelect({ ...choice.flags })}
    tabIndex={tabIndex}
    data-tile-transform-choice={choice.id}
  >
    {preview}
    <span className="tile-transform-choice-copy">
      <strong>{choice.label}</strong>
      <small>{choice.shortLabel === '—' ? 'No transform flags' : `${choice.shortLabel} flags`}</small>
    </span>
    <span className={`tile-transform-choice-state${active ? ' is-selected' : ''}${disabled ? ' is-disabled' : ''}`} aria-hidden="true">
      {active && <Check />}
      <span>{visibleState}</span>
    </span>
  </button>;
}

function TransformSwatch({ palette, sprite, tileset, tileId, choice, active, disabled, onSelect, onFocus, onBlur, buttonRef, tabIndex }: {
  palette: PixelDocument['palette'];
  sprite?: PixelSprite;
  tileset: PixelTileset;
  tileId: number;
  choice: TileTransformChoice;
  active: boolean;
  disabled: boolean;
  onSelect: (value: TileTransformFlags) => void;
  onFocus?: FocusEventHandler<HTMLButtonElement>;
  onBlur?: FocusEventHandler<HTMLButtonElement>;
  buttonRef?: (element: HTMLButtonElement | null) => void;
  tabIndex?: number;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.width = TILE_TRANSFORM_PREVIEW_SIDE;
    canvas.height = TILE_TRANSFORM_PREVIEW_SIDE;
    const context = canvas.getContext('2d');
    if (!context) return;
    context.clearRect(0, 0, canvas.width, canvas.height);
    const frameId = sprite?.frameIds[0];
    if (!sprite || !frameId || !tilesetHasLocalId(tileset, tileId)) return;
    let sourceRect: ReturnType<typeof tilesetTileSourceRect>;
    try { sourceRect = tilesetTileSourceRect(tileset, tileId, sprite); } catch { return; }
    const geometry = tileTransformPreviewGeometry(sourceRect.width, sourceRect.height, choice.flags, TILE_TRANSFORM_PREVIEW_SIDE);
    const source = window.document.createElement('canvas');
    source.width = geometry.sampleWidth;
    source.height = geometry.sampleHeight;
    const sourceContext = source.getContext('2d');
    if (!sourceContext) return;
    drawSpriteRegionThumbnail(
      sourceContext,
      sprite,
      frameId,
      palette,
      sourceRect,
      source.width,
      source.height,
    );
    context.save();
    context.imageSmoothingEnabled = false;
    context.translate(canvas.width / 2, canvas.height / 2);
    context.transform(geometry.transform.a, geometry.transform.b, geometry.transform.c, geometry.transform.d, 0, 0);
    context.drawImage(source, -geometry.drawWidth / 2, -geometry.drawHeight / 2, geometry.drawWidth, geometry.drawHeight);
    context.restore();
    source.width = 1;
    source.height = 1;
  }, [choice.flags, palette, sprite, tileId, tileset]);
  return <TileTransformChoiceControl
    choice={choice}
    active={active}
    disabled={disabled}
    onSelect={onSelect}
    onFocus={onFocus}
    onBlur={onBlur}
    buttonRef={buttonRef}
    tabIndex={tabIndex}
    preview={<span className="tile-transform-preview"><canvas ref={canvasRef} /></span>}
  />;
}

export function TileTransformPicker({ document, sprite, tileset, tileId, value, onChange: publishTransform, onClose, onControlFocus, onControlBlur, defaultChoiceRef }: {
  document: PixelDocument;
  sprite?: PixelSprite;
  tileset: PixelTileset;
  tileId: number;
  value: TileTransformFlags;
  onChange: (value: TileTransformFlags) => void;
  onClose: (source?: HTMLElement) => void;
  onControlFocus?: FocusEventHandler<HTMLButtonElement>;
  onControlBlur?: FocusEventHandler<HTMLButtonElement>;
  defaultChoiceRef?: (element: HTMLButtonElement | null) => void;
}) {
  const panelRef = useRef<HTMLElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const [focusedChoice, setFocusedChoice] = useState<{ scope: string; id: TileTransformChoice['id'] }>();
  const active = useRef(true);
  const scope = JSON.stringify([document.id, document.activeAssetId, tileset.id, tileId]);
  const currentChoice = useRef({ scope, transformations: tileset.transformations });
  useLayoutEffect(() => { currentChoice.current = { scope, transformations: tileset.transformations }; }, [scope, tileset.transformations]);
  const onChange = (value: TileTransformFlags) => {
    if (active.current && currentChoice.current.scope === scope && tileTransformFlagsAllowed(value, currentChoice.current.transformations)) publishTransform(value);
  };
  const close = (source?: HTMLElement) => { if (active.current && currentChoice.current.scope === scope) { active.current = false; onClose(source); } };
  useLayoutEffect(() => {
    active.current = true;
    const panel = panelRef.current;
    const target = panel?.querySelector<HTMLButtonElement>('.tile-transform-grid button[aria-pressed="true"]:not(:disabled)')
      ?? panel?.querySelector<HTMLButtonElement>('.tile-transform-grid button:not(:disabled)');
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    return () => { active.current = false; };
  }, []);
  const activeId = tileTransformChoiceId(value);
  const activeChoice = TILE_TRANSFORM_CHOICES.find((choice) => choice.id === activeId) ?? TILE_TRANSFORM_CHOICES[0]!;
  const activeAllowed = tileTransformChoiceAllowed(activeChoice, tileset.transformations);
  const focusedAllowed = focusedChoice?.scope === scope && TILE_TRANSFORM_CHOICES.some(choice => choice.id === focusedChoice.id && tileTransformChoiceAllowed(choice, tileset.transformations));
  const entryChoice = focusedAllowed ? focusedChoice!.id : activeAllowed ? activeId : 'identity';
  const ownsGrid = (grid: HTMLDivElement) => Boolean(active.current && currentChoice.current.scope === scope && grid?.isConnected && gridRef.current === grid);
  const availableChoiceButtons = (grid: HTMLDivElement) => Array.from(grid.querySelectorAll<HTMLButtonElement>('button[data-tile-transform-choice]')).filter(button => {
    const choice = TILE_TRANSFORM_CHOICES.find(choice => choice.id === button.dataset.tileTransformChoice);
    return button.isConnected && !button.disabled && choice && tileTransformChoiceAllowed(choice, currentChoice.current.transformations);
  });
  let sourceSize = `${tileset.tileWidth} × ${tileset.tileHeight}px`;
  try { if (sprite && tilesetHasLocalId(tileset, tileId)) { const rect = tilesetTileSourceRect(tileset, tileId, sprite); sourceSize = `${rect.width} × ${rect.height}px`; } } catch { /* Keep the nominal fallback label. */ }
  return <section ref={panelRef} id="tile-transform-picker" className="tile-transform-picker" aria-label="Tile transform preview" onKeyDown={(event) => {
    if (!active.current || currentChoice.current.scope !== scope || event.defaultPrevented || event.nativeEvent.isComposing || event.key !== 'Escape' || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault(); event.stopPropagation(); close(event.currentTarget);
  }}>
    <header>
      <span><strong>Tile transform</strong><small>Choose one exact session-local transform for tile ID {tileId}.</small></span>
      <button type="button" className="tile-transform-close" aria-label="Close tile transform preview" onFocus={onControlFocus} onBlur={onControlBlur} onClick={(event) => { if (!active.current || currentChoice.current.scope !== scope) return; close(event?.currentTarget); }}><X /><span>Close</span></button>
    </header>
    <div className="tile-transform-review" aria-label="Current tile transform review">
      <div><small>Selected tile source</small><strong>{sprite ? sprite.name : 'Source unavailable'}</strong><span>Tile ID {tileId} · {sprite ? sourceSize : `nominal ${sourceSize}`}</span></div>
      <div><small>Current transform</small><strong>{activeChoice.shortLabel} · {activeChoice.label}</strong><span>{activeAllowed ? 'Available under this tileset’s capabilities' : 'Unavailable under this tileset’s capabilities'}</span></div>
    </div>
    <p className="tile-transform-order-note"><strong>Tiled transform order</strong><span>Diagonal is applied first, then horizontal and vertical. A diagonal rectangular preview therefore swaps the visible footprint axes.</span></p>
    <div ref={gridRef} className="tile-transform-grid" aria-label="Eight tile transform choices" aria-describedby="tile-transform-picker-keys" onFocus={event => {
      if (!active.current || currentChoice.current.scope !== scope) return;
      if (!ownsGrid(event.currentTarget)) return;
      const button = availableChoiceButtons(event.currentTarget).find(button => button === (event.target as EventTarget));
      if (button) setFocusedChoice({ scope, id: button.dataset.tileTransformChoice as TileTransformChoice['id'] });
    }} onBlur={event => {
      if (!active.current || currentChoice.current.scope !== scope) return;
      if (!ownsGrid(event.currentTarget)) return;
      const buttons = availableChoiceButtons(event.currentTarget);
      if (buttons.some(button => button === (event.target as EventTarget)) && !buttons.some(button => button === event.relatedTarget)) setFocusedChoice(undefined);
    }} onKeyDown={event => {
      if (!active.current || currentChoice.current.scope !== scope) return;
      if (!ownsGrid(event.currentTarget) || event.defaultPrevented || event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
      const buttons = availableChoiceButtons(event.currentTarget), index = buttons.findIndex(button => button === event.target);
      const next = paletteNavigationIndex(event.key, index, buttons.length, 1), target = next === undefined ? undefined : buttons[next];
      if (!target) return;
      event.preventDefault(); event.stopPropagation();
      if (next !== index) {
        setFocusedChoice({ scope, id: target.dataset.tileTransformChoice as TileTransformChoice['id'] });
        target.focus({ preventScroll: true });
        target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      }
    }}>
      {TILE_TRANSFORM_CHOICES.map((choice) => <TransformSwatch
        key={choice.id}
        palette={document.palette}
        sprite={sprite}
        tileset={tileset}
        tileId={tileId}
        choice={choice}
        active={choice.id === activeId}
        disabled={!tileTransformChoiceAllowed(choice, tileset.transformations)}
        onSelect={onChange}
        onFocus={onControlFocus}
        onBlur={onControlBlur}
        buttonRef={choice.id === 'identity' ? defaultChoiceRef : undefined}
        tabIndex={choice.id === entryChoice ? 0 : -1}
      />)}
    </div>
    <p id="tile-transform-picker-keys" className="tile-transform-keyboard-note">Left/Right and Home/End browse available transforms. Enter/Space selects; Escape closes.</p>
    <footer><strong>Preview only</strong><span>Each nearest-neighbor sample aspect-fits the complete transformed footprint inside {TILE_TRANSFORM_PREVIEW_SIDE} × {TILE_TRANSFORM_PREVIEW_SIDE}px. Existing GIDs, source pixels, and canonical documents remain unchanged.</span></footer>
  </section>;
}
