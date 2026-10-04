import { useLayoutEffect, useRef, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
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
  useLayoutEffect(() => { currentSource.current = { sets, activeSetId, onSelect, active: true }; search.current = { query: "", at: 0 }; }, [sets, activeSetId, onSelect]);
  useLayoutEffect(() => () => { currentSource.current.active = false; search.current = { query: "", at: 0 }; }, []);
  const isCurrent = () => currentSource.current.active && currentSource.current.sets === sets && currentSource.current.activeSetId === activeSetId && currentSource.current.onSelect === onSelect;
  const ownsSource = (source: HTMLButtonElement, index: number) => Boolean(source?.isConnected && !source.disabled && isCurrent() && listRef.current?.isConnected && source.dataset.wangSetId === sets[index]?.id && listRef.current.querySelectorAll<HTMLButtonElement>("button[data-wang-set-id]")[index] === source);
  const navigate = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (!ownsSource(event.currentTarget, index) || event.defaultPrevented || event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
    const match = menuTypeahead(event.key, index, sets.map(set => set.name), search.current, event.timeStamp);
    const next = match ? match.index : event.shiftKey ? undefined : menuFocusIndex(event.key, index, sets.length);
    if (!match && next === undefined) { search.current = { query: "", at: 0 }; return; }
    const target = next === undefined ? undefined : listRef.current?.querySelectorAll<HTMLButtonElement>("button[data-wang-set-id]")[next];
    if (next !== undefined && (!target?.isConnected || target.disabled || target.dataset.wangSetId !== sets[next].id)) return;
    search.current = match?.state ?? { query: "", at: 0 };
    event.preventDefault(); event.stopPropagation();
    if (target && next !== index) {
      target.focus({ preventScroll: true });
      target.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
  };
  return (
    <div className="wang-set-list" role="group" aria-label="Wang terrain sets" aria-description="Up/Down and Home/End move focus. Type a terrain name to find it; Enter/Space selects." ref={listRef} onBlur={event => {
      if (isCurrent() && event.currentTarget === listRef.current && event.currentTarget.isConnected && !event.currentTarget.contains(event.relatedTarget)) search.current = { query: "", at: 0 };
    }}>
      {sets.length > 0 && <p className="wang-set-keyboard-note">Up/Down and Home/End move focus. Type a terrain name to find it; Enter/Space selects.</p>}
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
            onClick={() => onSelect(set.id)}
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
            aria-label={`Wang set ${set.id} mode`}
            value={set.type}
            aria-disabled={pending}
            onChange={(event) => { if (!pending) onChangeType(event.currentTarget.value as WangSet["type"]); }}
          >
            <option value="edge">Edge</option>
            <option value="corner">Corner</option>
            <option value="mixed">Mixed</option>
          </select>
        </label>
      </div>
      <div className="wang-color-list" role="group" aria-label={`Colors in Wang set ${set.name}, ID ${set.id}`}>
        {set.colors.map((color, colorIndex) => {
          let colorInput: HTMLInputElement | null = null;
          return <fieldset className="wang-color-card" key={color.id}>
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
                  onChange={(event) => {
                    if (pending || !event.currentTarget.isConnected || colorInput !== event.currentTarget) return;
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
                type="button"
                className="wang-color-delete"
                aria-label={`Delete Wang color ${color.name}, ID ${color.id}`}
                title={`Delete Wang color ${color.name}, ID ${color.id}`}
                aria-disabled={pending}
                onClick={(event) => onDeleteColor(color.id, event.currentTarget)}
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
