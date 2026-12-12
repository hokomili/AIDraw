import { useLayoutEffect } from 'react';
import { useEditorStore } from '../store';

/** Zoom in the store is relative to fit. The visible percentage is in artwork pixels. */
export function useCanvasView(scale: number, fit: number, setPan: (value: { x: number; y: number }) => void) {
  useLayoutEffect(() => {
    const view = {
      scale,
      // On small sprites, even five percent of fit can be larger than actual size.
      minZoom: Math.min(0.05, 1 / fit),
      maxZoom: Math.max(64, 1 / fit),
      center: (actualSize: boolean) => {
        setPan({ x: 0, y: 0 });
        useEditorStore.getState().setZoom(actualSize ? 1 / fit : 1);
      },
    };
    useEditorStore.setState({ canvasView: view });
    return () => {
      if (useEditorStore.getState().canvasView === view) useEditorStore.setState({ canvasView: undefined });
    };
  }, [scale, fit, setPan]);
}
