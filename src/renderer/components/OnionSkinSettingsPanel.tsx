import { RotateCcw, X } from 'lucide-react';
import { useLayoutEffect, useRef } from 'react';
import { EDITOR_DENSITY } from '../../common/editor-layout';
import { DEFAULT_ONION_SKIN_SETTINGS, MAX_ONION_SKIN_FRAMES_PER_SIDE, type OnionSkinSettings } from '../../common/onion-skin';

interface OnionSkinSettingsPanelProps {
  settings: OnionSkinSettings;
  onChange(settings: Partial<OnionSkinSettings>): void;
  onClose(source?: HTMLElement): void;
}

export function OnionSkinSettingsPanel({ settings, onChange, onClose }: OnionSkinSettingsPanelProps) {
  const active = useRef(true);
  useLayoutEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  const sources = useRef(new Map<keyof OnionSkinSettings, { source: HTMLInputElement | HTMLSelectElement; lease: object }>());
  const lease = {};
  const register = (key: keyof OnionSkinSettings, source: HTMLInputElement | HTMLSelectElement | null) => { if (source) sources.current.set(key, { source, lease }); else if (sources.current.get(key)?.lease === lease) sources.current.delete(key); };
  const close = (source?: HTMLElement) => { if (active.current) { active.current = false; onClose(source); } };
  const countOptions = Array.from({ length: MAX_ONION_SKIN_FRAMES_PER_SIDE + 1 }, (_, value) => value);
  const update = <K extends keyof OnionSkinSettings>(key: K, readValue: () => OnionSkinSettings[K], source: HTMLInputElement | HTMLSelectElement) => { const entry = sources.current.get(key); if (active.current && source.isConnected && entry?.source === source && entry.lease === lease) onChange({ [key]: readValue() }); };
  return <section id="onion-skin-settings" className="onion-settings-panel" aria-label="Onion skin settings" onKeyDown={(event) => {
      if (!active.current || event.defaultPrevented || event.nativeEvent.isComposing || event.key !== 'Escape' || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      event.preventDefault(); event.stopPropagation(); close(event.currentTarget);
    }}>
    <header><span><strong>Onion skin</strong><small>Saved locally across restarts · shared by pixel documents · document pixels do not change</small></span><button type="button" aria-label="Close onion skin settings" onClick={(event) => { if (event?.defaultPrevented) return; return close(event?.currentTarget); }}><X size={EDITOR_DENSITY.secondaryIcon} /></button></header>
    <div className="onion-settings-columns">
      <fieldset><legend>Previous frames</legend>
        <label><span>Count</span><select ref={(source) => register('previousFrames', source)} autoFocus value={settings.previousFrames} onChange={(event) => { if (event?.defaultPrevented) return; return update('previousFrames', () => Number(event.currentTarget.value), event.currentTarget); }}>{countOptions.map((value) => <option value={value} key={value}>{value}</option>)}</select></label>
        <label><span>Tint</span><input ref={(source) => register('previousTint', source)} aria-label="Previous onion tint" type="color" value={settings.previousTint} onChange={(event) => { if (event?.defaultPrevented) return; return update('previousTint', () => event.currentTarget.value, event.currentTarget); }} /></label>
        <label className="onion-opacity"><span>Opacity</span><input ref={(source) => register('previousOpacity', source)} aria-label="Previous onion opacity" type="range" min="0" max="1" step="0.01" value={settings.previousOpacity} onChange={(event) => { if (event?.defaultPrevented) return; return update('previousOpacity', () => Number(event.currentTarget.value), event.currentTarget); }} /><output>{Math.round(settings.previousOpacity * 100)}%</output></label>
      </fieldset>
      <fieldset><legend>Next frames</legend>
        <label><span>Count</span><select ref={(source) => register('nextFrames', source)} value={settings.nextFrames} onChange={(event) => { if (event?.defaultPrevented) return; return update('nextFrames', () => Number(event.currentTarget.value), event.currentTarget); }}>{countOptions.map((value) => <option value={value} key={value}>{value}</option>)}</select></label>
        <label><span>Tint</span><input ref={(source) => register('nextTint', source)} aria-label="Next onion tint" type="color" value={settings.nextTint} onChange={(event) => { if (event?.defaultPrevented) return; return update('nextTint', () => event.currentTarget.value, event.currentTarget); }} /></label>
        <label className="onion-opacity"><span>Opacity</span><input ref={(source) => register('nextOpacity', source)} aria-label="Next onion opacity" type="range" min="0" max="1" step="0.01" value={settings.nextOpacity} onChange={(event) => { if (event?.defaultPrevented) return; return update('nextOpacity', () => Number(event.currentTarget.value), event.currentTarget); }} /><output>{Math.round(settings.nextOpacity * 100)}%</output></label>
      </fieldset>
    </div>
    <footer><small>Farther frames fade as base opacity ÷ distance and render behind nearer frames.</small><button type="button" onClick={(event) => { if (event?.defaultPrevented) return; if (active.current) onChange({ ...DEFAULT_ONION_SKIN_SETTINGS }); }}><RotateCcw size={EDITOR_DENSITY.secondaryIcon} /> Reset</button></footer>
  </section>;
}
