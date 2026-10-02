import type { CollisionShape } from "@aidraw/core";
import { Trash2 } from "lucide-react";
import type { ReactNode } from "react";
import { MapObjectTypeSelect } from "./MapObjectTypeSelect";
import { ConfirmedNumberInput } from "./ConfirmedNumberInput";

type CollisionShapePatch = Partial<
  Pick<CollisionShape, "type" | "x" | "y" | "width" | "height">
>;

interface CollisionShapeManagerProps {
  tileId: number;
  shapes: CollisionShape[];
  selectedIds: string[];
  pending?: boolean;
  fallbackWidth: number;
  fallbackHeight: number;
  children: ReactNode;
  onSelect: (ids: string[]) => void;
  onChange: (shapeId: string, patch: CollisionShapePatch, label: string) => Promise<boolean> | boolean | undefined;
  onInvalid: (message: string) => void;
  onDelete: (shapeId: string, button: HTMLButtonElement) => void;
  onDeleteSelected: (shapeIds: string[]) => void;
}

function collisionTypeLabel(type: CollisionShape["type"]): string {
  return type === "rectangle"
    ? "Rectangle"
    : type === "ellipse"
      ? "Ellipse"
      : type === "polygon"
        ? "Polygon"
        : "Polyline";
}

export function CollisionShapeManager({
  tileId,
  shapes,
  selectedIds,
  pending = false,
  fallbackWidth,
  fallbackHeight,
  children,
  onSelect,
  onChange,
  onInvalid,
  onDelete,
  onDeleteSelected,
}: CollisionShapeManagerProps) {
  const shapeIdSet = new Set(shapes.map((shape) => shape.id));
  const activeSelectedIds = selectedIds.filter((id) => shapeIdSet.has(id));
  const noSelection = activeSelectedIds.length === 0;
  const allSelected = activeSelectedIds.length === shapes.length;
  const selectedSet = new Set(activeSelectedIds);
  const selectShape = (shapeId: string, additive: boolean) => {
    if (!additive) {
      onSelect([shapeId]);
      return;
    }
    onSelect(selectedSet.has(shapeId)
      ? activeSelectedIds.filter((id) => id !== shapeId)
      : [...activeSelectedIds, shapeId]);
  };

  return (
    <>
      <div
        className="tile-collision-selection-actions"
        role="group"
        aria-label={`Collision selection actions for tile ${tileId}`}
      >
        <strong>{activeSelectedIds.length} of {shapes.length} selected</strong>
        <button
          type="button"
          aria-label={`Select all collision shapes for tile ${tileId}`}
          aria-disabled={allSelected}
          data-selection-unavailable={allSelected}
          onClick={() => { if (allSelected) return; onSelect(shapes.map((shape) => shape.id)); }}
        >
          Select all
        </button>
        <button
          type="button"
          aria-label={`Clear collision selection for tile ${tileId}`}
          aria-disabled={noSelection}
          data-selection-unavailable={noSelection}
          onClick={() => { if (noSelection) return; onSelect([]); }}
        >
          Clear
        </button>
        <button
          type="button"
          className="tile-collision-delete-selected"
          aria-label={`Delete ${activeSelectedIds.length} selected collision shape${activeSelectedIds.length === 1 ? "" : "s"} from tile ${tileId}`}
          aria-disabled={noSelection || pending}
          data-selection-unavailable={noSelection}
          onClick={() => { if (noSelection || pending) return; onDeleteSelected(activeSelectedIds); }}
        >
          <Trash2 aria-hidden="true" />
          <span>Delete selected</span>
        </button>
      </div>
      {children}
      <small className="collision-selection-note">Changing type uses existing geometry. Use + Shape to create a new shape when a conversion is unavailable.</small>
      <div
        className="tile-collision-list"
        role="group"
        aria-label={`Collision shapes for tile ${tileId}`}
      >
        {shapes.map((shape, shapeIndex) => {
          const shapeNumber = shapeIndex + 1;
          const selected = selectedSet.has(shape.id);
          const typeLabel = collisionTypeLabel(shape.type);
          return (
            <fieldset
              className={`tile-collision-card${selected ? " is-selected" : ""}`}
              aria-label={`Collision shape ${shapeNumber}, ID ${shape.id}, ${typeLabel}`}
              key={shape.id}
              onClick={(event) => {
                const target = event.target as { closest?: (selector: string) => Element | null };
                if (target.closest?.("input, select, button, label")) return;
                selectShape(shape.id, event.shiftKey);
              }}
            >
              <legend>
                <label className="tile-collision-selection-toggle">
                  <input
                    aria-label={`Select collision shape ${shapeNumber}, ID ${shape.id}`}
                    type="checkbox"
                    checked={selected}
                    onChange={(event) => onSelect(event.currentTarget.checked
                      ? selected
                        ? activeSelectedIds
                        : [...activeSelectedIds, shape.id]
                      : activeSelectedIds.filter((id) => id !== shape.id))}
                  />
                  <span>
                    <strong>Shape {shapeNumber}</strong>
                    <small>Shape ID {shape.id}</small>
                  </span>
                </label>
                <em className="tile-collision-selection-state" aria-hidden="true">
                  {selected ? "Selected" : "Not selected"}
                </em>
              </legend>
              <div className="tile-collision-fields">
                <label className="tile-collision-field is-type">
                  <span>Type</span>
                  <MapObjectTypeSelect
                    object={shape}
                    label={`Collision shape ${shapeNumber}, ID ${shape.id}, type`}
                    disabled={false}
                    pending={pending}
                    creationAction="+ Shape"
                    onChange={(replacement) => onChange(shape.id, { type: replacement.type }, "Change collision type")}
                    onInvalid={onInvalid}
                  />
                </label>
                <button
                  type="button"
                  className="tile-collision-delete"
                  aria-label={`Delete collision shape ${shapeNumber}, ID ${shape.id}`}
                  title={`Delete collision shape ${shapeNumber}, ID ${shape.id}`}
                  aria-disabled={pending}
                  onClick={(event) => onDelete(shape.id, event.currentTarget)}
                >
                  <Trash2 aria-hidden="true" />
                  <span>Delete shape {shapeNumber}</span>
                </button>
                <label className="tile-collision-field">
                  <span>X</span>
                  <ConfirmedNumberInput
                    aria-label={`Collision shape ${shapeNumber}, ID ${shape.id}, X`}
                    pending={pending}
                    value={shape.x}
                    onCommit={(x) => onChange(shape.id, { x }, "Move collision")}
                  />
                </label>
                <label className="tile-collision-field">
                  <span>Y</span>
                  <ConfirmedNumberInput
                    aria-label={`Collision shape ${shapeNumber}, ID ${shape.id}, Y`}
                    pending={pending}
                    value={shape.y}
                    onCommit={(y) => onChange(shape.id, { y }, "Move collision")}
                  />
                </label>
                <label className="tile-collision-field">
                  <span>Width</span>
                  <ConfirmedNumberInput
                    aria-label={`Collision shape ${shapeNumber}, ID ${shape.id}, width`}
                    pending={pending}
                    min={1}
                    value={shape.width ?? fallbackWidth}
                    onCommit={(width) => onChange(shape.id, { width }, "Resize collision")}
                  />
                </label>
                <label className="tile-collision-field">
                  <span>Height</span>
                  <ConfirmedNumberInput
                    aria-label={`Collision shape ${shapeNumber}, ID ${shape.id}, height`}
                    pending={pending}
                    min={1}
                    value={shape.height ?? fallbackHeight}
                    onCommit={(height) => onChange(shape.id, { height }, "Resize collision")}
                  />
                </label>
              </div>
            </fieldset>
          );
        })}
      </div>
    </>
  );
}
