import { useState } from 'react';
import { ArrowLeftRight, Check } from 'lucide-react';
import { useEditorStore } from '../store';

const swatches = [
  '#172032', '#4b5872', '#8494ab', '#c6d2df', '#ffffff', '#f2cf9c', '#bf815d', '#724442',
  '#e34b67', '#f87949', '#f9bf48', '#86be55', '#21aa9d', '#39a8df', '#3861d5', '#9662d7',
];

export function DrawingColors() {
  const foreground = useEditorStore(state => state.primaryColor);
  const background = useEditorStore(state => state.secondaryColor);
  const setColor = useEditorStore(state => state.setColor);
  const [draft, setDraft] = useState<string>();
  const [recent, setRecent] = useState<string[]>([]);
  const choose = (hex: string) => {
    setDraft(undefined);
    const value = hex.toLowerCase();
    setColor(value);
    if (!swatches.includes(value)) setRecent(list => [value, ...list.filter(item => item !== value)].slice(0, 8));
  };
  const commit = () => {
    if (!draft) { setDraft(undefined); return; }
    const code = draft.replace(/^#/, '').trim();
    if (/^[\da-f]{6}$/i.test(code)) choose('#' + code);
    else setDraft(undefined);
  };
  return <section className="drawing-colors" aria-label="Drawing colors">
    <div className="section-heading"><span>Drawing color</span>
      <button type="button" aria-label="Swap foreground and background" title="Swap foreground and background"
        onClick={() => { useEditorStore.setState({ primaryColor: background, secondaryColor: foreground }); setDraft(undefined); }}>
        <ArrowLeftRight size={14}/>
      </button>
    </div>
    <div className="ink-fields">
      <input type="color" aria-label="Choose drawing color" value={foreground.slice(0, 7)} onChange={e => choose(e.target.value)}/>
      <input aria-label="Drawing color hex" maxLength={7} spellCheck={false}
        value={draft ?? foreground.slice(0, 7).toUpperCase()} onChange={event => setDraft(event.target.value)}
        onBlur={commit} onKeyDown={event => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === 'Enter') { event.preventDefault(); commit(); }
          if (event.key === 'Escape') { event.preventDefault(); setDraft(undefined); }
        }}/>
      <input type="color" aria-label="Secondary drawing color" title="Secondary color" value={background.slice(0, 7)}
        onChange={event => useEditorStore.getState().setSecondaryColor(event.target.value)}/>
    </div>
    <div className="ink-swatches">{[...swatches, ...recent].map(color => {
      const active = foreground.toLowerCase() === color;
      return <button key={color} type="button" style={{ backgroundColor: color }} aria-label={`Use ${color}`} aria-pressed={active}
        title={color.toUpperCase()} onClick={() => choose(color)}>{active && <Check size={15}/>}</button>;
    })}</div>
  </section>;
}
