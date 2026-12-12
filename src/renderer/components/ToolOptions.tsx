import { createContext, useContext, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight } from 'lucide-react';

const OptionsHost = createContext<HTMLElement | null>(null);
const RegisterHost = createContext<((node: HTMLDivElement | null) => void) | null>(null);

export function ToolOptionsProvider({ children }: { children: ReactNode }) {
  const [host, setHost] = useState<HTMLDivElement | null>(null);
  return <RegisterHost.Provider value={setHost}>
    <OptionsHost.Provider value={host}>{children}</OptionsHost.Provider>
  </RegisterHost.Provider>;
}

export function ToolOptionsSlot() {
  return <div id="tool-options" ref={useContext(RegisterHost)} />;
}

// Render the controls outside the measured drawing surface. The canvas keeps
// ownership of draft state, refs and callbacks when the visible tool changes.
export function ToolOptions({ children }: { children: ReactNode }) {
  const host = useContext(OptionsHost);
  return host ? createPortal(children, host) : null;
}

export function OptionsStrip({ children, label }: { children: ReactNode; label: string }) {
  const strip = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ left: false, right: false });
  useLayoutEffect(() => {
    const node = strip.current!;
    const update = () => {
      const left = node.scrollLeft > 1;
      const right = node.scrollWidth - node.clientWidth - node.scrollLeft > 1;
      setEdges(old => old.left === left && old.right === right ? old : { left, right });
    };
    const resize = new ResizeObserver(update);
    resize.observe(node);
    resize.observe(node.firstElementChild!);
    node.addEventListener('scroll', update);
    return () => { resize.disconnect(); node.removeEventListener('scroll', update); };
  }, []);
  const move = (direction: number) => {
    if (strip.current) strip.current.scrollBy({ left: direction * strip.current.clientWidth * 0.72 });
  };
  return <div className="options-strip">
    {edges.left && <button className="scroll-strip left" aria-label={`Previous ${label}`} onClick={() => move(-1)}><ChevronLeft size={16}/></button>}
    <div className="options-viewport" ref={strip}><div className="options-track">{children}</div></div>
    {edges.right && <button className="scroll-strip right" aria-label={`More ${label}`} onClick={() => move(1)}><ChevronRight size={16}/></button>}
  </div>;
}
