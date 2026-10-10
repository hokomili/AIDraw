import { useLayoutEffect, useRef, type CSSProperties, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import type { WangSet } from "@aidraw/core";
import { Trash2 } from "lucide-react";
import { colorWithRgb } from "../../common/palette-color";
import { ConfirmedNumberInput } from "./ConfirmedNumberInput";
import { ConfirmedTextInput } from "./ConfirmedTextInput";
import { menuFocusIndex, menuTypeahead, type MenuTypeaheadState } from "../popover-navigation";

interface WangTerrainSetListProps {
  sets: WangSet[];
  activeSetId?: string;
  onSelect: (setId: string) => void;
}

interface WangTerrainSetEditorProps {
  set: WangSet;
  children: ReactNode;
  onRename: (name: string) => Promise<boolean> | boolean | undefined;
  onChangeType: (type: WangSet["type"]) => void;
  onChangeColor: (
    colorIndex: number,
    patch: Partial<Pick<WangSet["colors"][number], "color" | "name" | "probability">>,
    label: string,
  ) => Promise<boolean> | boolean | undefined;
  onDeleteColor: (colorId: number, button: HTMLButtonElement) => void;
  pending?: boolean;
}

function wangSetTypeLabel(type: WangSet["type"]): string {
  return type === "edge" ? "Edge" : type === "corner" ? "Corner" : "Mixed";
}

export function WangTerrainSetList({ sets, activeSetId, onSelect }: WangTerrainSetListProps) {
  const listRef = useRef<HTMLDivElement>(null);
  const currentSource = useRef({ sets, activeSetId, onSelect, active: true });
  const search = useRef<MenuTypeaheadState>({ query: "", at: 0 });
  const focusedRow = useRef<HTMLButtonElement | null>(null);
  useLayoutEffect(() => { currentSource.current = { sets, activeSetId, onSelect, active: true }; search.current = { query: "", at: 0 }; }, [sets, activeSetId, onSelect]);
  useLayoutEffect(() => () => { currentSource.current.active = false; search.current = { query: "", at: 0 }; }, []);
  const isCurrent = () => currentSource.current.active && currentSource.current.sets === sets && currentSource.current.activeSetId === activeSetId && currentSource.current.onSelect === onSelect;
  const ownsSource = (source: HTMLButtonElement, index: number) => Boolean(source?.isConnected && !source.disabled && isCurrent() && listRef.current?.isConnected && source.dataset.wangSetId === sets[index]?.id && listRef.current.querySelectorAll<HTMLButtonElement>("button[data-wang-set-id]")[index] === source);
  useLayoutEffect(() => () => { focusedRow.current = null; }, []);
  useLayoutEffect(() => {
    const previous = focusedRow.current;
    if (!previous || previous.isConnected) return;
    focusedRow.current = null;
    const dom = previous.ownerDocument, list = listRef.current;
    if (!isCurrent() || !dom.hasFocus() || dom.activeElement !== dom.body || !list?.isConnected || list.ownerDocument !== dom) return;
    const candidates = Array.from(list.querySelectorAll<HTMLButtonElement>("button[data-wang-set-id]")).filter(source => source.isConnected && !source.disabled && source.ownerDocument === dom && sets.some(set => set.id === source.dataset.wangSetId));
    const target = candidates.find(source => source.dataset.wangSetId === activeSetId) ?? candidates[0] ?? (sets.length === 0 ? list : undefined);
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: "nearest", inline: "nearest" });
  });
  const navigate = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (!isCurrent()) return;
    const source = event.currentTarget, list = listRef.current, dom = source.ownerDocument;
    if (!ownsSource(source, index) || event.target !== source || !dom.hasFocus() || dom.activeElement !== source
      || !list || list.ownerDocument !== dom || list.closest('[hidden]') || event.defaultPrevented || event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
    const match = menuTypeahead(event.key, index, sets.map(set => set.name), search.current, event.timeStamp);
    const next = match ? match.index : event.shiftKey ? undefined : menuFocusIndex(event.key, index, sets.length);
    if (!match && next === undefined) { search.current = { query: "", at: 0 }; return; }
    const target = next === undefined ? undefined : list.querySelectorAll<HTMLButtonElement>("button[data-wang-set-id]")[next];
    if (next !== undefined && (!target?.isConnected || target.disabled || target.ownerDocument !== dom || target.dataset.wangSetId !== sets[next].id)) return;
    search.current = match?.state ?? { query: "", at: 0 };
    event.preventDefault(); event.stopPropagation();
    if (target && next !== index) {
      target.focus({ preventScroll: true });
      target.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
  };
  return (
    <div className="wang-set-list" role="group" aria-label="Wang terrain sets" aria-description="Up/Down and Home/End move focus. Type a terrain name to find it; Enter/Space selects." ref={listRef} tabIndex={sets.length === 0 ? -1 : undefined} onFocus={event => {
      if (!isCurrent() || event.currentTarget !== listRef.current || !event.currentTarget.isConnected) return;
      const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("button[data-wang-set-id]"));
      const source = buttons.find(button => button === (event.target as EventTarget));
      if (source && ownsSource(source, buttons.indexOf(source)) && source.ownerDocument === event.currentTarget.ownerDocument && source.ownerDocument.hasFocus() && source.ownerDocument.activeElement === source) focusedRow.current = source;
    }} onBlur={event => {
      if (isCurrent() && event.currentTarget === listRef.current && event.currentTarget.isConnected && !event.currentTarget.contains(event.relatedTarget)) search.current = { query: "", at: 0 };
      if (isCurrent() && event.currentTarget === listRef.current && focusedRow.current === (event.target as EventTarget) && event.target.isConnected) focusedRow.current = null;
    }}>
      {sets.length > 0 ? <p className="wang-set-keyboard-note">Up/Down and Home/End move focus. Type a terrain name to find it; Enter/Space selects.</p> : <p className="wang-set-keyboard-note" role="status">No Wang terrain sets.</p>}
      {sets.map((set, index) => {
        const selected = activeSetId === set.id;
        const typeLabel = wangSetTypeLabel(set.type);
        return (
          <button
            type="button"
            className={`wang-set-row${selected ? " is-active" : ""}`}
            key={set.id}
            aria-label={`Select Wang terrain set ${set.name}, ID ${set.id}, ${typeLabel} mode`}
            aria-pressed={selected}
            onClick={(event) => { if (!isCurrent()) return; if (event?.defaultPrevented) return; if (event && !ownsSource(event.currentTarget, index)) return; return onSelect(set.id); }}
            data-wang-set-id={set.id}
            onKeyDown={(event) => navigate(event, index)}
          >
            <span
              aria-hidden="true"
              className="wang-set-swatch"
              style={{ "--terrain": set.colors[0]?.color ?? "#ff6b7a" } as CSSProperties}
            />
            <span className="wang-set-copy">
              <strong>{set.name}</strong>
              <small>Set ID {set.id} · {typeLabel} · {set.colors.length} color{set.colors.length === 1 ? "" : "s"} · {set.tiles.length} mapped tile{set.tiles.length === 1 ? "" : "s"}</small>
            </span>
            <span className="wang-set-state" aria-hidden="true">{selected ? "Selected" : "Select"}</span>
          </button>
        );
      })}
    </div>
  );
}

export function WangTerrainSetEditor({
  set,
  children,
  onRename,
  onChangeType,
  onChangeColor,
  onDeleteColor,
  pending = false,
}: WangTerrainSetEditorProps) {
  const modeInput = useRef<{ owner: object; source: HTMLSelectElement } | null>(null);
  const modeOwner = {};
  const colorList = useRef<HTMLDivElement>(null);
  const browseButton = useRef<HTMLButtonElement>(null);
  const colorSearch = useRef<MenuTypeaheadState>({ query: "", at: 0 });
  const colorOwner = useRef<{ set: WangSet; onRename: WangTerrainSetEditorProps['onRename']; onChangeType: WangTerrainSetEditorProps['onChangeType']; onChangeColor: WangTerrainSetEditorProps['onChangeColor']; onDeleteColor: WangTerrainSetEditorProps['onDeleteColor'] } | undefined>(undefined);
  useLayoutEffect(() => {
    const owner = { set, onRename, onChangeType, onChangeColor, onDeleteColor };
    colorOwner.current = owner;
    colorSearch.current = { query: "", at: 0 };
    return () => { if (colorOwner.current === owner) { colorOwner.current = undefined; colorSearch.current = { query: "", at: 0 }; } };
  }, [set, onRename, onChangeType, onChangeColor, onDeleteColor]);
  const colorsAreCurrent = () => colorOwner.current?.set === set && colorOwner.current.onRename === onRename
    && colorOwner.current.onChangeType === onChangeType && colorOwner.current.onChangeColor === onChangeColor && colorOwner.current.onDeleteColor === onDeleteColor;
  const browseColors = (event: MouseEvent<HTMLButtonElement>) => { if (!colorsAreCurrent()) return; if (event?.defaultPrevented) return;
    const source = event.currentTarget, list = colorList.current, dom = source.ownerDocument;
    if (!colorsAreCurrent() || !source.isConnected || source.disabled || source !== browseButton.current || !dom.hasFocus() || dom.activeElement !== source
      || !list?.isConnected || list.ownerDocument !== dom || list.closest('[hidden]') || set.colors.length === 0) return;
    const cards = list.querySelectorAll<HTMLFieldSetElement>('.wang-color-card'), target = cards[0];
    if (cards.length !== set.colors.length || !target?.isConnected || target.disabled || target.ownerDocument !== dom || target.dataset.wangColorId !== String(set.colors[0].id)) return;
    colorSearch.current = { query: "", at: 0 };
    target.focus({ preventScroll: true }); target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  };
  const navigateColor = (event: KeyboardEvent<HTMLFieldSetElement>, index: number) => {
    if (!colorsAreCurrent()) return;
    const source = event.currentTarget, list = colorList.current, dom = source.ownerDocument;
    if (!colorsAreCurrent() || !source.isConnected || source.disabled || event.target !== source || !dom.hasFocus() || dom.activeElement !== source
      || !list?.isConnected || list.ownerDocument !== dom || list.closest('[hidden]') || event.defaultPrevented || event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
    const cards = list.querySelectorAll<HTMLFieldSetElement>('.wang-color-card');
    if (index < 0 || index >= set.colors.length || cards.length !== set.colors.length || cards[index] !== source || source.dataset.wangColorId !== String(set.colors[index].id)) return;
    const match = menuTypeahead(event.key, index, set.colors.map(color => color.name), colorSearch.current, event.timeStamp);
    const next = match ? match.index : event.shiftKey ? undefined : menuFocusIndex(event.key, index, cards.length);
    if (!match && next === undefined) { colorSearch.current = { query: "", at: 0 }; return; }
    const target = next === undefined ? undefined : cards[next];
    if (next !== undefined && (!target?.isConnected || target.disabled || target.ownerDocument !== dom || target.dataset.wangColorId !== String(set.colors[next].id))) return;
    colorSearch.current = match?.state ?? { query: "", at: 0 };
    event.preventDefault(); event.stopPropagation();
    if (target && next !== index) { target.focus({ preventScroll: true }); target.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }
  };
  const typeLabel = wangSetTypeLabel(set.type);
  return (
    <div className="wang-editor">
      <div className="wang-active-set">
        <span>
          <strong>{set.name}</strong>
          <small>Selected set · ID {set.id}</small>
        </span>
        <em>{typeLabel} mode</em>
      </div>
      <div className="wang-set-fields">
        <label className="field">
          <span>Set name</span>
          <ConfirmedTextInput
            aria-label={`Wang set ${set.id} name`}
            value={set.name}
            maxLength={100}
            pending={pending}
            onCommit={onRename}
          />
        </label>
        <label className="field">
          <span>Mode</span>
          <select
            ref={(source) => {
              if (source) modeInput.current = { owner: modeOwner, source };
              else if (modeInput.current?.owner === modeOwner) modeInput.current = null;
            }}
            aria-label={`Wang set ${set.id} mode`}
            value={set.type}
            aria-disabled={pending}
            onChange={(event) => { if (event?.defaultPrevented) return;
              const registration = modeInput.current;
              if (pending || !event.currentTarget.isConnected || event.currentTarget.disabled || registration?.owner !== modeOwner || registration.source !== event.currentTarget) return;
              onChangeType(event.currentTarget.value as WangSet["type"]);
            }}
          >
            <option value="edge">Edge</option>
            <option value="corner">Corner</option>
            <option value="mixed">Mixed</option>
          </select>
        </label>
      </div>
      <div className="wang-color-heading"><strong>Wang colors</strong><button ref={browseButton} type="button" className="wang-color-browse" aria-label="Browse Wang colors" aria-disabled={set.colors.length === 0 || undefined} onClick={browseColors}>Browse colors</button></div>
      <p className="wang-color-keyboard-note">Browse colors focuses the first card. Up/Down and Home/End browse cards; type a color name to find it. Tab reaches their controls.</p>
      <div className="wang-color-list" role="group" aria-label={`Colors in Wang set ${set.name}, ID ${set.id}`} ref={colorList} aria-description="Browse colors focuses the first card. Up/Down and Home/End browse cards; type a color name to find it. Tab reaches their controls." onBlur={(event) => { if (colorsAreCurrent() && event.currentTarget === colorList.current && event.currentTarget.isConnected && !event.currentTarget.contains(event.relatedTarget)) colorSearch.current = { query: "", at: 0 }; }}>
        {set.colors.map((color, colorIndex) => {
          let colorInput: HTMLInputElement | null = null;
          let deleteButton: HTMLButtonElement | null = null;
          return <fieldset className="wang-color-card" key={color.id} tabIndex={-1} data-wang-color-id={String(color.id)} onKeyDown={(event) => navigateColor(event, colorIndex)}>
            <legend>
              <strong>{color.name}</strong>
              <small>Color ID {color.id}</small>
            </legend>
            <div className="wang-color-controls">
              <label className="wang-color-field is-color">
                <span>Color</span>
                <input
                  key={JSON.stringify([set.id, color.id])}
                  ref={(source) => { colorInput = source; }}
                  aria-label={`Wang color ${color.id} value`}
                  type="color"
                  value={color.color.slice(0, 7)}
                  aria-disabled={pending}
                  onChange={(event) => { if (event?.defaultPrevented) return;
                    if (pending || !event.currentTarget.isConnected || event.currentTarget.disabled || colorInput !== event.currentTarget) return;
                    const rgb = event.currentTarget.value;
                    if (rgb.toLowerCase() === color.color.slice(0, 7).toLowerCase()) return;
                    onChangeColor(colorIndex, { color: colorWithRgb(color.color, rgb) }, "Change Wang color");
                  }}
                />
              </label>
              <label className="wang-color-field is-name">
                <span>Name</span>
                <ConfirmedTextInput
                  aria-label={`Wang color ${color.id} name`}
                  value={color.name}
                  maxLength={100}
                  pending={pending}
                  onCommit={(name) => onChangeColor(colorIndex, { name }, "Rename Wang color")}
                />
              </label>
              <label className="wang-color-field is-probability">
                <span>Probability</span>
                <ConfirmedNumberInput
                  aria-label={`Wang color ${color.id} probability`}
                  min={0}
                  step={0.05}
                  value={color.probability}
                  pending={pending}
                  onCommit={(probability) => onChangeColor(colorIndex, { probability }, "Change Wang probability")}
                />
              </label>
              <button
                key={JSON.stringify([set.id, color.id])}
                ref={(source) => { deleteButton = source; }}
                type="button"
                className="wang-color-delete"
                aria-label={`Delete Wang color ${color.name}, ID ${color.id}`}
                title={`Delete Wang color ${color.name}, ID ${color.id}`}
                aria-disabled={pending}
                onClick={(event) => { if (event?.defaultPrevented) return;
                  if (pending || !event.currentTarget.isConnected || event.currentTarget.disabled || deleteButton !== event.currentTarget) return;
                  return onDeleteColor(color.id, event.currentTarget);
                }}
              >
                <Trash2 aria-hidden="true" />
                <span>Delete color {color.id}</span>
              </button>
            </div>
          </fieldset>;
        })}
      </div>
      {children}
    </div>
  );
}
