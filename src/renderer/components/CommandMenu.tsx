import { useEffect, useId, useLayoutEffect, useRef, useState, type ComponentType } from 'react';
import { ArrowDown, ArrowUp, CornerDownLeft, Search } from 'lucide-react';

export interface StudioCommand {
  label: string;
  group: string;
  icon: ComponentType<{ size?: number }>;
  keys?: string;
  keywords?: string;
  run(): void;
}

export function CommandMenu({ commands }: { commands: StudioCommand[] }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const listId = useId();
  const [query, setQuery] = useState('');
  const [cursor, setCursor] = useState(0);
  const terms = query.trim().toLocaleLowerCase().split(/\s+/);
  const matches = commands.filter(action => {
    const description = [action.label, action.group, action.keywords].join(' ').toLocaleLowerCase();
    return terms.every(term => description.includes(term));
  });
  const active = Math.min(cursor, matches.length - 1);
  const open = () => {
    if (!dialog.current || dialog.current.open || document.querySelector('[aria-modal=true]:not(.command-menu)')) return;
    setQuery('');
    setCursor(0);
    dialog.current.setAttribute('aria-modal', 'true');
    dialog.current.showModal();
    input.current?.focus();
  };
  useEffect(() => {
    const handle = (event: KeyboardEvent) => {
      if (event.isComposing || event.defaultPrevented || event.repeat || event.altKey || event.shiftKey ||
        !(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'k') return;
      if (document.querySelector('[aria-modal=true]:not(.command-menu)')) return;
      event.preventDefault();
      if (dialog.current?.open) dialog.current.close();
      else open();
    };
    window.addEventListener('keydown', handle);
    return () => window.removeEventListener('keydown', handle);
  }, []);
  useLayoutEffect(() => {
    if (dialog.current?.open) document.getElementById(`${listId}-${active}`)?.scrollIntoView({ block: 'nearest' });
  }, [listId, active, query]);

  const choose = (action?: StudioCommand) => {
    if (!action || !dialog.current?.open) return;
    dialog.current.removeAttribute('aria-modal');
    dialog.current.close();
    action.run();
  };
  const key = navigator.platform.includes('Mac') ? '⌘K' : 'Ctrl K';
  return <>
    <button className="command-trigger" aria-label="Find a command" title={`Find a command (${key})`} aria-keyshortcuts="Meta+K Control+K" onClick={open}>
      <Search size={15} /><span>Find</span><kbd>{key}</kbd>
    </button>
    <dialog className="command-menu" ref={dialog} onClose={e => e.currentTarget.removeAttribute('aria-modal')} aria-label="Find a command" onClick={event => {
      if (event.target === event.currentTarget) dialog.current?.close();
    }} onKeyDown={event => {
      if (event.nativeEvent.isComposing) return;
      if (event.key === 'Enter') { event.preventDefault(); choose(matches[active]); }
      if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && matches.length) {
        event.preventDefault();
        setCursor((active + (event.key === 'ArrowDown' ? 1 : -1) + matches.length) % matches.length);
      }
    }}>
      <label><Search size={20} />
        <input ref={input} role="combobox" aria-label="Search tools and commands" aria-expanded="true" autoComplete="off"
          aria-controls={listId} aria-activedescendant={active >= 0 ? `${listId}-${active}` : undefined}
          placeholder="Search tools, files and panels…" value={query} onChange={e => { setQuery(e.target.value); setCursor(0); }}/>
        <kbd>Esc</kbd>
      </label>
      <div id={listId} role="listbox" aria-label="Commands">
        {matches.map(({ label, group, icon: Icon, keys }, index) =>
          <button key={group + label + index} role="option" id={`${listId}-${index}`} tabIndex={-1} aria-selected={index === active}
            onMouseDown={e => e.preventDefault()} onClick={() => choose(matches[index])}>
            <Icon size={17} /><span>{label}</span><small>{group}</small>{keys && <kbd>{keys}</kbd>}
          </button>)}
        {!matches.length && <p>No matching commands in this workspace.</p>}
      </div>
      <footer><ArrowUp size={14}/><ArrowDown size={14}/> Navigate <CornerDownLeft size={14}/> Run command</footer>
    </dialog>
  </>;
}
