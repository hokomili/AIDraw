import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { InterchangeReport } from '../common/contracts';
import { usePointerState } from './canvas/use-pointer-state';
import { useEditorStore } from './store';

/** Mount this report view separately for each document. */
export function useInterchangeReports(documentId: string, reportPulse: number) {
  const [reports, setReports, reportsRef] = usePointerState<InterchangeReport[]>([]);
  const [selected, setSelected, selectedRef] = usePointerState<InterchangeReport | undefined>(undefined);
  const [loading, setLoading, loadingRef] = usePointerState(true);
  const [error, setError] = useState<string>();
  const [retry, setRetry] = useState(0);
  const mounted = useRef(false);
  useLayoutEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const isCurrent = () => mounted.current && useEditorStore.getState().snapshot?.activeDocumentId === documentId;
  useEffect(() => {
    let active = true;
    let owned = useEditorStore.getState().snapshot?.activeDocumentId === documentId;
    const unsubscribe = useEditorStore.subscribe((state) => { if (state.snapshot?.activeDocumentId !== documentId) owned = false; });
    setLoading(true); setError(undefined);
    void (async () => {
      try {
        const result = await window.aidraw.listInterchangeReports(documentId);
        if (!active || !mounted.current || !owned) return;
        if (result.some((report) => !report.documentIds.includes(documentId))) throw new Error('Reports belong to another document.');
        setReports(result);
      } catch {
        if (active && mounted.current && owned) setError('Reports could not be loaded. Refresh to try again; previously loaded reports are retained.');
      } finally {
        unsubscribe();
        if (active && mounted.current) {
          setLoading(false);
          if (!owned) setError('The document changed while reports were loading. Refresh to load its reports.');
        }
      }
    })();
    return () => { active = false; unsubscribe(); };
  }, [documentId, reportPulse, retry, setLoading, setReports]);
  return { reports, selected, loading, error,
    refresh: () => { if (isCurrent() && !loadingRef.current) { setLoading(true); setRetry((value) => value + 1); } },
    select: (report: InterchangeReport) => { if (isCurrent() && reportsRef.current.includes(report) && report.documentIds.includes(documentId)) setSelected(report); },
    close: (report: InterchangeReport) => { if (isCurrent() && selectedRef.current === report) setSelected(undefined); },
  };
}
