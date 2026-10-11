import { useLayoutEffect, useRef, type MouseEvent, type ReactNode } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { focusDisclosureTriggerBeforeCollapse } from '../disclosure-focus';

export function MapSetupDisclosure({
  children,
  expanded,
  onExpandedChange,
  summary,
  label = 'Map setup',
  idPrefix = 'tilemap-map-setup',
}: {
  children: ReactNode;
  expanded: boolean;
  onExpandedChange: (expanded: boolean) => void;
  summary: string;
  label?: string;
  idPrefix?: string;
}) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const committed = useRef<{ expanded: boolean; onExpandedChange: (expanded: boolean) => void } | undefined>(undefined);
  useLayoutEffect(() => {
    committed.current = { expanded, onExpandedChange };
    return () => { committed.current = undefined; };
  }, [expanded, onExpandedChange]);
  const contentId = `${idPrefix}-controls`;
  const summaryId = `${idPrefix}-summary`;

  const toggle = (event: MouseEvent<HTMLButtonElement>) => {
    const current = committed.current;
    if (!current) return;
    const source = event.currentTarget;
    if (event.defaultPrevented || !source.isConnected || source !== triggerRef.current) return;
    if (current.expanded) {
      focusDisclosureTriggerBeforeCollapse(
        current.expanded,
        Boolean(contentRef.current?.contains(globalThis.document.activeElement)),
        () => triggerRef.current?.focus(),
      );
    }
    // Preserve successive activation intent before the controlled repaint.
    current.expanded = !current.expanded;
    current.onExpandedChange(current.expanded);
  };

  return (
    <section className="map-setup-disclosure">
      <button
        ref={triggerRef}
        type="button"
        className="map-setup-disclosure-trigger"
        aria-controls={contentId}
        aria-describedby={summaryId}
        aria-expanded={expanded}
        aria-label={`${expanded ? 'Hide' : 'Show'} ${label.toLowerCase()}`}
        onClick={toggle}
      >
        <span className="map-setup-disclosure-copy">
          <strong>{label}</strong>
          <small id={summaryId}>{summary}</small>
        </span>
        {expanded ? <ChevronDown aria-hidden="true" /> : <ChevronRight aria-hidden="true" />}
      </button>
      <div ref={contentRef} id={contentId} hidden={!expanded}>
        {children}
      </div>
    </section>
  );
}
