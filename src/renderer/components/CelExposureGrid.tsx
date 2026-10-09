import { useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type FocusEvent, type KeyboardEvent, type MouseEvent } from 'react';
import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Link2, Unlink2, X } from 'lucide-react';
import { pixelRawCelForFrame, type PixelSprite } from '@aidraw/core';
import { EDITOR_DENSITY } from '../../common/editor-layout';
import { flattenLayerTree } from '../../common/layer-tree';
import { isWritableSpriteLayer } from '../../common/sprite-layer-access';
import { exposureNavigationTarget } from '../cel-exposure-navigation';

const MAX_VISIBLE_EXPOSURE_FRAMES = 12;
const MAX_VISIBLE_EXPOSURE_LAYERS = 6;
type ExposureSourceKind = 'cell' | 'frame' | 'layer';

interface CelExposureGridProps {
  sprite: PixelSprite;
  activeFrameId: string;
  activeLayerId?: string;
  onSelect(frameId: string, layerId: string): void;
  onToggleLink(layerId: string, frameId: string): Promise<boolean | void> | boolean | void;
  onClose(source?: HTMLElement): void;
}

export function CelExposureGrid({ sprite, activeFrameId, activeLayerId, onSelect, onToggleLink, onClose }: CelExposureGridProps) {
  const helpId = useId();
  const cells = useRef(new Map<string, HTMLButtonElement>());
  const frameHeaders = useRef(new Map<string, HTMLButtonElement>());
  const layerHeaders = useRef(new Map<string, HTMLButtonElement>());
  const refLeases = useRef({ cells: new Map<string, object>(), frameHeaders: new Map<string, object>(), layerHeaders: new Map<string, object>() });
  const refLease = {};
  const focusedButton = useRef<HTMLButtonElement | null>(null);
  const pendingFocus = useRef<{ key: string; source: HTMLButtonElement; sprite: PixelSprite } | undefined>(undefined);
  const active = useRef(true);
  const linkPendingRef = useRef(false);
  const [linkPending, setLinkPending] = useState(false);
  const [linkFailure, setLinkFailure] = useState<{ sprite: PixelSprite; frameId: string; layerId?: string; message: string }>();
  const currentSource = useRef({ sprite, activeFrameId, activeLayerId });
  useLayoutEffect(() => { active.current = true; return () => { active.current = false; pendingFocus.current = undefined; focusedButton.current = null; }; }, []);
  useLayoutEffect(() => { currentSource.current = { sprite, activeFrameId, activeLayerId }; }, [sprite, activeFrameId, activeLayerId]);
  const isCurrent = () => active.current && currentSource.current.sprite === sprite
    && currentSource.current.activeFrameId === activeFrameId && currentSource.current.activeLayerId === activeLayerId;
  const layers = useMemo(() => flattenLayerTree(sprite.layers, sprite.layerIds).map(({ entry }) => entry).filter((layer) => layer.type === 'pixel'), [sprite.layerIds, sprite.layers]);
  const resolvedLayerId = layers.some((layer) => layer.id === activeLayerId) ? activeLayerId! : layers[0]?.id;
  const activeFrameIndex = Math.max(0, sprite.frameIds.indexOf(activeFrameId));
  const activeLayerIndex = Math.max(0, layers.findIndex((layer) => layer.id === resolvedLayerId));
  const [framePaging, setFramePaging] = useState(() => ({ selection: activeFrameId, index: activeFrameIndex, page: Math.floor(activeFrameIndex / MAX_VISIBLE_EXPOSURE_FRAMES) }));
  const [layerPaging, setLayerPaging] = useState(() => ({ selection: resolvedLayerId, index: activeLayerIndex, page: Math.floor(activeLayerIndex / MAX_VISIBLE_EXPOSURE_LAYERS) }));
  // Reconcile changed selection before committing children, preserving independent
  // paging across revisions and following only the axis whose selection changed.
  const sameFrame = framePaging.selection === activeFrameId && framePaging.index === activeFrameIndex;
  const sameLayer = layerPaging.selection === resolvedLayerId && layerPaging.index === activeLayerIndex;
  const framePage = sameFrame ? framePaging.page : Math.floor(activeFrameIndex / MAX_VISIBLE_EXPOSURE_FRAMES);
  const layerPage = sameLayer ? layerPaging.page : Math.floor(activeLayerIndex / MAX_VISIBLE_EXPOSURE_LAYERS);
  const setFramePage = (page: number) => setFramePaging({ selection: activeFrameId, index: activeFrameIndex, page });
  const setLayerPage = (page: number) => setLayerPaging({ selection: resolvedLayerId, index: activeLayerIndex, page });
  if (!sameFrame) setFramePage(framePage);
  if (!sameLayer) setLayerPage(layerPage);
  const framePageCount = Math.max(1, Math.ceil(sprite.frameIds.length / MAX_VISIBLE_EXPOSURE_FRAMES));
  const layerPageCount = Math.max(1, Math.ceil(layers.length / MAX_VISIBLE_EXPOSURE_LAYERS));
  const boundedFramePage = Math.min(framePage, framePageCount - 1);
  const boundedLayerPage = Math.min(layerPage, layerPageCount - 1);
  const frameStart = boundedFramePage * MAX_VISIBLE_EXPOSURE_FRAMES;
  const layerStart = boundedLayerPage * MAX_VISIBLE_EXPOSURE_LAYERS;
  const frames = sprite.frameIds.slice(frameStart, frameStart + MAX_VISIBLE_EXPOSURE_FRAMES);
  const shownLayers = layers.slice(layerStart, layerStart + MAX_VISIBLE_EXPOSURE_LAYERS);
  const currentPage = useRef({ frameIds: frames, layerIds: shownLayers.map((layer) => layer.id) });
  useLayoutEffect(() => { currentPage.current = { frameIds: frames, layerIds: shownLayers.map((layer) => layer.id) }; });
  const gridStyle = { gridTemplateColumns: `112px repeat(${Math.max(1, frames.length)}, 38px)` } as CSSProperties;
  const activeLayer = layers.find((layer) => layer.id === resolvedLayerId);
  const activeRawCel = activeLayer ? pixelRawCelForFrame(sprite, activeLayer.id, activeFrameId) : undefined;
  const linkedSourceId = activeRawCel?.linkedToCelId;
  const linkedSource = linkedSourceId && Object.hasOwn(sprite.cels, linkedSourceId) ? sprite.cels[linkedSourceId] : undefined;
  const linkedFrameIndex = linkedSource ? sprite.frameIds.indexOf(linkedSource.frameId) : -1;
  const linkedLayer = linkedSource && Object.hasOwn(sprite.layers, linkedSource.layerId) ? sprite.layers[linkedSource.layerId] : undefined;
  const linkDescription = linkedSourceId
    ? linkedFrameIndex >= 0 && linkedLayer ? `Linked to frame ${linkedFrameIndex + 1} · ${linkedLayer.name}.` : 'Linked cel unavailable.'
    : activeRawCel ? 'Independent cel.' : 'Missing cel exposure.';
  const activeCanLink = Boolean(activeLayer && activeRawCel && isWritableSpriteLayer(sprite, activeLayer.id) && (linkedSourceId || activeFrameIndex > 0));
  const entryFrameId = frames.includes(activeFrameId) ? activeFrameId : frames[0];
  const entryLayerId = shownLayers.some((layer) => layer.id === resolvedLayerId) ? resolvedLayerId : shownLayers[0]?.id;
  const cellKey = (frameId: string, layerId: string) => JSON.stringify([frameId, layerId]);
  const ownsSource = (source: HTMLButtonElement, frameId: string, layerId: string, sourceKind: ExposureSourceKind) => {
    const registered = sourceKind === 'cell' ? cells.current.get(cellKey(frameId, layerId))
      : sourceKind === 'frame' ? frameHeaders.current.get(frameId) : layerHeaders.current.get(layerId);
    return Boolean(source?.isConnected && registered === source);
  };
  const select = (event: MouseEvent<HTMLButtonElement>, frameId: string, layerId: string, sourceKind: ExposureSourceKind) => {
    if (isCurrent() && ownsSource(event.currentTarget, frameId, layerId, sourceKind)) { pendingFocus.current = undefined; onSelect(frameId, layerId); }
  };
  const close = (source?: HTMLElement) => { if (isCurrent()) { active.current = false; pendingFocus.current = undefined; focusedButton.current = null; onClose(source); } };
  const browseFrames = (page: number) => { if (isCurrent() && page >= 0 && page < framePageCount && page !== boundedFramePage) { pendingFocus.current = undefined; setFramePage(page); } };
  const browseLayers = (page: number) => { if (isCurrent() && page >= 0 && page < layerPageCount && page !== boundedLayerPage) { pendingFocus.current = undefined; setLayerPage(page); } };
  const toggleLink = async () => {
    if (!isCurrent() || !activeCanLink || !activeLayer || linkPendingRef.current) return;
    linkPendingRef.current = true; setLinkPending(true); setLinkFailure(undefined);
    const fail = (message: string) => { if (isCurrent()) setLinkFailure({ sprite, frameId: activeFrameId, layerId: activeLayerId, message }); };
    try {
      const applied = await onToggleLink(activeLayer.id, activeFrameId);
      if (applied === false) fail('The cel link was not changed. Review the current exposure before trying again.');
    } catch {
      fail('The cel link update could not be confirmed. Check the current exposure before trying again.');
    } finally { linkPendingRef.current = false; if (active.current) setLinkPending(false); }
  };
  const linkError = linkFailure?.sprite === sprite && linkFailure.frameId === activeFrameId && linkFailure.layerId === activeLayerId ? linkFailure.message : undefined;
  const focusHandlers = {
    onFocus: (event: FocusEvent<HTMLButtonElement>) => {
      if (isCurrent() && event.currentTarget.isConnected && document.activeElement === event.currentTarget
        && [...cells.current.values(), ...frameHeaders.current.values(), ...layerHeaders.current.values()].includes(event.currentTarget)) focusedButton.current = event.currentTarget;
    },
    onBlur: (event: FocusEvent<HTMLButtonElement>) => {
      if (event.currentTarget.isConnected) {
        if (focusedButton.current === event.currentTarget) focusedButton.current = null;
        if (pendingFocus.current?.source === event.currentTarget) pendingFocus.current = undefined;
      }
    },
  };

  useLayoutEffect(() => {
    const request = pendingFocus.current;
    pendingFocus.current = undefined;
    if (request && focusedButton.current === request.source) focusedButton.current = null;
    if (!active.current) return;
    const ownsRequest = request && request.sprite === sprite && resolvedLayerId && request.key === cellKey(activeFrameId, resolvedLayerId)
      && (document.activeElement === request.source || (!request.source.isConnected && document.activeElement === document.body));
    const requested = ownsRequest ? cells.current.get(request.key) : undefined;
    const removed = focusedButton.current && !focusedButton.current.isConnected;
    if (removed) focusedButton.current = null;
    const recover = !request && removed && document.activeElement === document.body;
    const entry = entryFrameId && entryLayerId ? cells.current.get(cellKey(entryFrameId, entryLayerId)) : undefined;
    const target = requested ?? (recover ? entry : undefined);
    if (document.hasFocus() && target?.isConnected) { target.focus({ preventScroll: true }); target.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }
  });

  const navigate = (event: KeyboardEvent<HTMLButtonElement>, frameId: string, layerId: string, sourceKind: ExposureSourceKind) => {
    if (!isCurrent() || event.defaultPrevented || event.nativeEvent.isComposing || event.altKey || event.shiftKey || (event.ctrlKey && event.metaKey)) return;
    if (!ownsSource(event.currentTarget, frameId, layerId, sourceKind)
      || !currentPage.current.frameIds.includes(frameId) || !currentPage.current.layerIds.includes(layerId)) return;
    const next = exposureNavigationTarget(event.key, { frame: sprite.frameIds.indexOf(frameId), layer: layers.findIndex((layer) => layer.id === layerId) }, sprite.frameIds.length, layers.length, event.ctrlKey || event.metaKey);
    if (!next) return;
    event.preventDefault(); event.stopPropagation();
    const nextFrameId = sprite.frameIds[next.frame]; const nextLayerId = layers[next.layer].id;
    pendingFocus.current = { key: cellKey(nextFrameId, nextLayerId), source: event.currentTarget, sprite };
    setFramePage(Math.floor(next.frame / MAX_VISIBLE_EXPOSURE_FRAMES));
    setLayerPage(Math.floor(next.layer / MAX_VISIBLE_EXPOSURE_LAYERS));
    onSelect(nextFrameId, nextLayerId);
    // Boundary keys need no React state change, so also handle an already visible cell.
    const target = cells.current.get(cellKey(nextFrameId, nextLayerId));
    if (target?.isConnected) { pendingFocus.current = undefined; target.focus({ preventScroll: true }); target.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }
  };

  return <section className="cel-exposure-panel" aria-label="Cel exposure grid" aria-busy={linkPending} onKeyDown={(event) => {
    if (!isCurrent() || event.defaultPrevented || event.nativeEvent.isComposing || event.key !== 'Escape' || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault(); event.stopPropagation(); close(event.currentTarget);
  }}>
    <header>
      <span><strong>Cel exposure</strong><small>{layers.length} pixel layer{layers.length === 1 ? '' : 's'} × {sprite.frameIds.length} frame{sprite.frameIds.length === 1 ? '' : 's'}</small></span>
      <span className="cel-exposure-paging">
        <button aria-label="Previous layer page" aria-disabled={boundedLayerPage === 0} onClick={(event) => { if (event?.defaultPrevented) return; return browseLayers(Math.max(0, boundedLayerPage - 1)); }}><ChevronUp size={EDITOR_DENSITY.secondaryIcon} /></button>
        <small>Layers {layers.length ? layerStart + 1 : 0}–{Math.min(layers.length, layerStart + shownLayers.length)}</small>
        <button aria-label="Next layer page" aria-disabled={boundedLayerPage >= layerPageCount - 1} onClick={(event) => { if (event?.defaultPrevented) return; return browseLayers(Math.min(layerPageCount - 1, boundedLayerPage + 1)); }}><ChevronDown size={EDITOR_DENSITY.secondaryIcon} /></button>
        <button aria-label="Previous frame page" aria-disabled={boundedFramePage === 0} onClick={(event) => { if (event?.defaultPrevented) return; return browseFrames(Math.max(0, boundedFramePage - 1)); }}><ChevronLeft size={EDITOR_DENSITY.secondaryIcon} /></button>
        <small>Frames {frameStart + 1}–{Math.min(sprite.frameIds.length, frameStart + frames.length)}</small>
        <button aria-label="Next frame page" aria-disabled={boundedFramePage >= framePageCount - 1} onClick={(event) => { if (event?.defaultPrevented) return; return browseFrames(Math.min(framePageCount - 1, boundedFramePage + 1)); }}><ChevronRight size={EDITOR_DENSITY.secondaryIcon} /></button>
      </span>
      <button className="cel-exposure-close" aria-label="Close cel exposure grid" onClick={(event) => { if (event?.defaultPrevented) return; return close(event?.currentTarget); }}><X size={EDITOR_DENSITY.secondaryIcon} /></button>
    </header>
    <span id={helpId} className="visually-hidden">Arrow keys select a cel across frames and layers. Home and End select the first or last frame in the layer. Control or Command with Home or End selects the first or last cel in the sprite. Selecting a cel pauses preview.</span>
    <div className="cel-exposure-grid" role="grid" aria-label="Layer and frame cel exposures" aria-describedby={helpId} aria-rowcount={layers.length + 1} aria-colcount={sprite.frameIds.length + 1}>
      <div className="cel-exposure-row cel-exposure-head" role="row" aria-rowindex={1} style={gridStyle}>
        <span role="columnheader" aria-colindex={1}>Layer / frame</span>
        {frames.map((frameId) => <button key={frameId} role="columnheader" aria-colindex={sprite.frameIds.indexOf(frameId) + 2} tabIndex={-1} {...focusHandlers} ref={(node) => { if (node) { refLeases.current.frameHeaders.set(frameId, refLease); frameHeaders.current.set(frameId, node); } else if (refLeases.current.frameHeaders.get(frameId) === refLease) { refLeases.current.frameHeaders.delete(frameId); frameHeaders.current.delete(frameId); } }} className={frameId === activeFrameId ? 'is-active' : ''} onClick={(event) => { if (event?.defaultPrevented) return; return resolvedLayerId && select(event, frameId, resolvedLayerId, 'frame'); }} onKeyDown={(event) => entryLayerId && navigate(event, frameId, entryLayerId, 'frame')} aria-label={`Select frame ${sprite.frameIds.indexOf(frameId) + 1}`}>{sprite.frameIds.indexOf(frameId) + 1}</button>)}
      </div>
      {shownLayers.map((layer, index) => <div className="cel-exposure-row" role="row" aria-rowindex={layerStart + index + 2} style={gridStyle} key={layer.id}>
        <button role="rowheader" aria-colindex={1} tabIndex={-1} {...focusHandlers} ref={(node) => { if (node) { refLeases.current.layerHeaders.set(layer.id, refLease); layerHeaders.current.set(layer.id, node); } else if (refLeases.current.layerHeaders.get(layer.id) === refLease) { refLeases.current.layerHeaders.delete(layer.id); layerHeaders.current.delete(layer.id); } }} className={layer.id === resolvedLayerId ? 'is-active' : ''} onClick={(event) => { if (event?.defaultPrevented) return; return select(event, activeFrameId, layer.id, 'layer'); }} onKeyDown={(event) => entryFrameId && navigate(event, entryFrameId, layer.id, 'layer')} title={layer.name}><span>{layer.name}</span>{layer.locked ? <small>locked</small> : !layer.visible ? <small>hidden</small> : null}</button>
        {frames.map((frameId) => {
          const raw = pixelRawCelForFrame(sprite, layer.id, frameId);
          const status = raw?.linkedToCelId ? 'linked' : raw && Object.keys(raw.chunks).length ? 'painted' : raw ? 'blank' : 'missing';
          const selected = layer.id === resolvedLayerId && frameId === activeFrameId;
          return <button role="gridcell" aria-colindex={sprite.frameIds.indexOf(frameId) + 2} aria-selected={selected} aria-label={`${layer.name}, frame ${sprite.frameIds.indexOf(frameId) + 1}: ${status}`} title={`${layer.name} · frame ${sprite.frameIds.indexOf(frameId) + 1} · ${status}`} className={`${selected ? 'is-active ' : ''}is-${status}`} key={frameId}
            tabIndex={frameId === entryFrameId && layer.id === entryLayerId ? 0 : -1}
            ref={(node) => { const key = cellKey(frameId, layer.id); if (node) { refLeases.current.cells.set(key, refLease); cells.current.set(key, node); } else if (refLeases.current.cells.get(key) === refLease) { refLeases.current.cells.delete(key); cells.current.delete(key); } }}
            {...focusHandlers}
            onKeyDown={(event) => navigate(event, frameId, layer.id, 'cell')}
            onClick={(event) => { if (event?.defaultPrevented) return; return select(event, frameId, layer.id, 'cell'); }}>{status === 'linked' ? '↗' : status === 'painted' ? '●' : status === 'blank' ? '○' : '–'}</button>;
        })}
      </div>)}
    </div>
    <footer>
      <span><strong>{activeLayer?.name ?? 'No pixel layer'} · frame {activeFrameIndex + 1}</strong><small>{linkDescription}</small></span>
      <button key={JSON.stringify([sprite.id, activeFrameId, resolvedLayerId])} disabled={!activeCanLink} aria-disabled={linkPending || undefined} title={activeLayer && !isWritableSpriteLayer(sprite, activeLayer.id) ? 'Show and unlock this layer and its parent groups before changing the cel.' : undefined} onClick={(event) => { if (event?.defaultPrevented) return; return void toggleLink(); }}>{linkPending ? 'Updating cel…' : activeRawCel?.linkedToCelId ? <><Unlink2 size={EDITOR_DENSITY.secondaryIcon} /> Unlink copy</> : <><Link2 size={EDITOR_DENSITY.secondaryIcon} /> Link previous</>}</button>
    </footer>
    {linkError && <p className="entry-dialog-error" role="alert">{linkError}</p>}
    <small className="cel-exposure-note">Linking clears this exposure's own pixels and follows the previous resolved cel. Unlinking snapshots the currently resolved pixels. Hidden or locked layers and parent groups are read-only here.</small>
  </section>;
}
