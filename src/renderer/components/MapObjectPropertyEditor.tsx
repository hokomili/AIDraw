import type { CollisionShape } from '@aidraw/core';
import { useState } from 'react';
import { CustomPropertyEditor } from './CustomPropertyEditor';
import { MapSetupDisclosure } from './MapSetupDisclosure';
import { useEditorStore } from '../store';
import type { CustomPropertyAction, CustomPropertyValue } from '../custom-properties';

export function MapObjectPropertyEditor({ shape, disabled, onChange }: {
  shape: CollisionShape;
  disabled: boolean;
  onChange: (properties: Record<string, CustomPropertyValue>, action: CustomPropertyAction) => Promise<boolean> | boolean | undefined;
}) {
  const [nameDraft, setNameDraft] = useState('');
  const [valueDraft, setValueDraft] = useState('');
  const expanded = useEditorStore((state) => state.workspaceLayoutPreferences.mapObjectPropertiesExpanded ?? true);
  const propertyCount = Object.keys(shape.properties).length;
  return <MapSetupDisclosure label="Object properties" idPrefix="map-object-properties" expanded={expanded}
    summary={`${propertyCount} custom ${propertyCount === 1 ? 'property' : 'properties'}`}
    onExpandedChange={(nextExpanded) => {
      const state = useEditorStore.getState();
      const current = state.workspaceLayoutPreferences;
      state.setWorkspaceLayoutPreferences({
        ...current,
        paletteCyclesExpanded: current.paletteCyclesExpanded ?? true,
        tilesetSetupExpanded: current.tilesetSetupExpanded ?? true,
        illustrationGuidesExpanded: current.illustrationGuidesExpanded ?? true,
        illustrationLayerFiltersExpanded: current.illustrationLayerFiltersExpanded ?? true,
        illustrationObjectFiltersExpanded: current.illustrationObjectFiltersExpanded ?? true,
        illustrationTextStyleExpanded: current.illustrationTextStyleExpanded ?? true,
        illustrationShadowExpanded: current.illustrationShadowExpanded ?? true,
        mapObjectPropertiesExpanded: nextExpanded,
      });
    }}>
    <CustomPropertyEditor title="Object properties" scopeLabel="Map object" className="map-object-properties" properties={shape.properties}
      disabled={disabled || !expanded} nameDraft={nameDraft} valueDraft={valueDraft}
      onNameDraftChange={setNameDraft} onValueDraftChange={setValueDraft}
      onChange={(properties, action) => {
        if (useEditorStore.getState().workspaceLayoutPreferences.mapObjectPropertiesExpanded === false) return false;
        return onChange(properties, action);
      }} />
  </MapSetupDisclosure>;
}
