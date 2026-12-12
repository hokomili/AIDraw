import { useCallback, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Repeat2 } from 'lucide-react';
import {
  DEFAULT_WORKSPACE_LAYOUT_PREFERENCES,
  MIN_INSPECTOR_EXPANDED_WIDTH,
  inspectorWidthAfterKeyboardMove,
} from '../../common/workspace-layout';
import { InspectorPointerResizeSession, cancelInspectorResizeIfCollapsed } from '../inspector-resize-session';

export interface InspectorLayoutControlsProps {
  collapsed: boolean;
  savedWidth: number;
  effectiveWidth: number;
  maximumEffectiveWidth: number;
  onResizePreview(width: number): void;
  onResizeCommit(width: number): void;
  onResizeCancel(): void;
  onReset(): void;
}

export function InspectorLayoutControls({
  collapsed,
  savedWidth,
  effectiveWidth,
  maximumEffectiveWidth,
  onResizePreview,
  onResizeCommit,
  onResizeCancel,
  onReset,
}: InspectorLayoutControlsProps) {
  const [resizeSession] = useState(() => new InspectorPointerResizeSession());
  const mountedRef = useRef(false);
  // Consecutive key events can arrive before the controlled width is painted.
  const acceptedWidthRef = useRef(effectiveWidth);
  const controlsRef = useRef<InspectorLayoutControlsProps>({
    collapsed, savedWidth, effectiveWidth, maximumEffectiveWidth, onResizePreview, onResizeCommit, onResizeCancel, onReset,
  });

  useLayoutEffect(() => {
    controlsRef.current = { collapsed, savedWidth, effectiveWidth, maximumEffectiveWidth, onResizePreview, onResizeCommit, onResizeCancel, onReset };
  }, [collapsed, savedWidth, effectiveWidth, maximumEffectiveWidth, onResizePreview, onResizeCommit, onResizeCancel, onReset]);

  useLayoutEffect(() => {
    acceptedWidthRef.current = effectiveWidth;
  }, [collapsed, savedWidth, effectiveWidth, maximumEffectiveWidth]);

  useLayoutEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (resizeSession.cancel()) controlsRef.current.onResizeCancel();
    };
  }, [resizeSession]);

  useLayoutEffect(() => {
    if (cancelInspectorResizeIfCollapsed(collapsed, resizeSession)) onResizeCancel();
  }, [collapsed, onResizeCancel, resizeSession]);

  const finishPointerResize = useCallback((event: { pointerId: number; clientX: number }) => {
    const current = controlsRef.current;
    if (!mountedRef.current || current.collapsed) return;
    const finished = resizeSession.finish(event.pointerId, event.clientX, current.maximumEffectiveWidth);
    if (!finished) return;
    acceptedWidthRef.current = finished.width;
    if (finished.width !== finished.startWidth) current.onResizeCommit(finished.width);
    current.onResizeCancel();
  }, [resizeSession]);

  const cancelPointerResize = useCallback((event: { pointerId: number }) => {
    const current = controlsRef.current;
    if (!mountedRef.current || current.collapsed) return;
    if (resizeSession.cancel(event.pointerId)) {
      acceptedWidthRef.current = Math.min(current.savedWidth, current.maximumEffectiveWidth);
      current.onResizeCancel();
    }
  }, [resizeSession]);

  useLayoutEffect(() => {
    const cancel = (event: globalThis.PointerEvent) => {
      cancelPointerResize(event);
    };
    const blur = () => {
      const current = controlsRef.current;
      if (mountedRef.current && resizeSession.cancel()) {
        acceptedWidthRef.current = Math.min(current.savedWidth, current.maximumEffectiveWidth);
        current.onResizeCancel();
      }
    };
    // The handle moves during preview; complete at the window boundary as well.
    window.addEventListener('pointerup', finishPointerResize, true);
    window.addEventListener('pointercancel', cancel, true);
    window.addEventListener('blur', blur);
    return () => {
      window.removeEventListener('pointerup', finishPointerResize, true);
      window.removeEventListener('pointercancel', cancel, true);
      window.removeEventListener('blur', blur);
    };
  }, [cancelPointerResize, finishPointerResize, resizeSession]);

  const handleKeyboardResize = (event: KeyboardEvent<HTMLDivElement>) => {
    const current = controlsRef.current;
    if (!mountedRef.current || current.collapsed || event.defaultPrevented || event.nativeEvent.isComposing || event.ctrlKey || event.metaKey || event.altKey) return;
    const previousWidth = acceptedWidthRef.current;
    const width = inspectorWidthAfterKeyboardMove(previousWidth, event.key, event.shiftKey, current.maximumEffectiveWidth);
    if (width === undefined) return;
    event.preventDefault();
    event.stopPropagation();
    const cancelledPreview = resizeSession.cancel();
    if (cancelledPreview) current.onResizeCancel();
    acceptedWidthRef.current = width;
    if (width !== previousWidth || (cancelledPreview && width !== Math.min(current.savedWidth, current.maximumEffectiveWidth))) current.onResizeCommit(width);
  };

  const clamped = effectiveWidth !== savedWidth;
  const atDefault = savedWidth === DEFAULT_WORKSPACE_LAYOUT_PREFERENCES.inspectorExpandedWidth;

  return (
    <div className="inspector-layout-controls" data-default={atDefault}>
      <div
        className="inspector-resize-handle"
        role="separator"
        aria-label="Resize inspector sidebar"
        aria-describedby="inspector-resize-help"
        aria-orientation="vertical"
        aria-valuemin={MIN_INSPECTOR_EXPANDED_WIDTH}
        aria-valuemax={maximumEffectiveWidth}
        aria-valuenow={effectiveWidth}
        aria-valuetext={clamped ? `${effectiveWidth} pixels shown; ${savedWidth} pixels saved` : `${effectiveWidth} pixels`}
        tabIndex={0}
        onKeyDown={handleKeyboardResize}
        onPointerDown={(event) => {
          const current = controlsRef.current;
          if (!mountedRef.current || current.collapsed) return;
          if (event.button === 0 && resizeSession.begin(event.pointerId, event.clientX, acceptedWidthRef.current, event.currentTarget)) {
            event.preventDefault();
            event.currentTarget.focus({ preventScroll: true });
            current.onResizePreview(acceptedWidthRef.current);
          }
        }}
        onPointerMove={(event) => {
          const current = controlsRef.current;
          if (!mountedRef.current || current.collapsed) return;
          const width = resizeSession.width(event.pointerId, event.clientX, current.maximumEffectiveWidth);
          if (width !== undefined) {
            acceptedWidthRef.current = width;
            current.onResizePreview(width);
          }
        }}
        onPointerUp={finishPointerResize}
        onPointerCancel={cancelPointerResize}
        onLostPointerCapture={cancelPointerResize}
      >
        <span aria-hidden="true" />
      </div>
      <span id="inspector-resize-help" className="visually-hidden">
        Use Left and Right Arrow keys to resize. Home uses {MIN_INSPECTOR_EXPANDED_WIDTH} pixels. End uses the current {maximumEffectiveWidth} pixel viewport maximum.
        {clamped ? ` ${savedWidth} pixels remain saved until a visible resize is committed.` : ''}
      </span>
      <span className="inspector-layout-summary">
        <strong>Width</strong>
        <small>{clamped ? `${effectiveWidth}px · saved ${savedWidth}px` : `${effectiveWidth}px wide`}</small>
      </span>
      <button
        type="button"
        className="inspector-layout-reset"
        aria-label="Reset inspector layout to default"
        title="Reset inspector layout to default"
        disabled={atDefault}
        onClick={() => {
          const current = controlsRef.current;
          if (!mountedRef.current || current.collapsed || current.savedWidth === DEFAULT_WORKSPACE_LAYOUT_PREFERENCES.inspectorExpandedWidth) return;
          if (resizeSession.cancel()) current.onResizeCancel();
          acceptedWidthRef.current = Math.min(DEFAULT_WORKSPACE_LAYOUT_PREFERENCES.inspectorExpandedWidth, current.maximumEffectiveWidth);
          current.onReset();
        }}
      >
        <Repeat2 size={16} />
        <span>Reset</span>
      </button>
    </div>
  );
}
