import { useLayoutEffect, useRef, type FocusEvent } from 'react';
import { useConfirmedFieldDraft, type FieldCommit } from '../use-confirmed-field-draft';

interface PaletteAlphaInputProps {
  label: string;
  title: string;
  value: number;
  disabled: boolean;
  pending: boolean;
  onCommit: FieldCommit<number>;
  onFocusSource: (source: HTMLInputElement, event: FocusEvent<HTMLInputElement>) => void;
  onBlurSource: (source: HTMLInputElement, event: FocusEvent<HTMLInputElement>) => void;
}

export function PaletteAlphaInput({ label, title, value, disabled, pending, onCommit, onFocusSource, onBlurSource }: PaletteAlphaInputProps) {
  const sourceRef = useRef<HTMLInputElement>(null);
  const currentSource = useRef({ label, title, value, disabled, pending, onCommit, onFocusSource, onBlurSource });
  useLayoutEffect(() => { currentSource.current = { label, title, value, disabled, pending, onCommit, onFocusSource, onBlurSource }; }, [label, title, value, disabled, pending, onCommit, onFocusSource, onBlurSource]);
  const active = useRef(true);
  useLayoutEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  const isCurrentSource = () => {
    if (!active.current) return false;
    const current = currentSource.current;
    return current.label === label && current.title === title && Object.is(current.value, value)
      && current.disabled === disabled && current.pending === pending && current.onCommit === onCommit
      && current.onFocusSource === onFocusSource && current.onBlurSource === onBlurSource;
  };
  const { input, error } = useConfirmedFieldDraft(value, (raw, original) => {
    if (!raw.trim()) return { value: original };
    const alpha = Number(raw);
    return Number.isInteger(alpha) && alpha >= 0 && alpha <= 255
      ? { value: alpha }
      : { error: 'Enter a whole alpha value from 0 to 255.' };
  }, onCommit, disabled || pending);
  const ownsSource = (source: HTMLInputElement) => source?.isConnected && sourceRef.current === source;
  return <>
    <input ref={sourceRef} aria-label={label} title={title} type="number" min={0} max={255} step={1} disabled={disabled} {...input}
      readOnly={pending || input.readOnly} aria-busy={pending || input['aria-busy']}
      onChange={(event) => { if (isCurrentSource() && ownsSource(event.currentTarget) && !disabled && !pending) input.onChange(event); }}
      onKeyDown={(event) => { if (isCurrentSource() && ownsSource(event.currentTarget) && !disabled && !pending) input.onKeyDown(event); }}
      onFocus={(event) => { if (isCurrentSource() && ownsSource(event.currentTarget)) onFocusSource(event.currentTarget, event); }}
      onBlur={(event) => {
        if (!isCurrentSource() || !ownsSource(event.currentTarget)) return;
        onBlurSource(event.currentTarget, event);
        if (!disabled && !pending) input.onBlur();
      }}
    />
    {error && <small role="alert">{error}</small>}
  </>;
}
