import type { CSSProperties, ReactNode } from "react";
import type { WangSet } from "@aidraw/core";
import { Trash2 } from "lucide-react";
import { colorWithRgb } from "../../common/palette-color";
import { ConfirmedNumberInput } from "./ConfirmedNumberInput";
import { ConfirmedTextInput } from "./ConfirmedTextInput";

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
  return (
    <div className="wang-set-list" role="group" aria-label="Wang terrain sets">
      {sets.map((set) => {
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
