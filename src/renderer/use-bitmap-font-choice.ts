import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { resolveBitmapFontId, type BitmapFont } from '@aidraw/core';
import { usePointerState } from './canvas/use-pointer-state';

/** Preserve an own confirmed creation until its font table reaches React. */
export function useBitmapFontChoice(documentId: string, fonts: BitmapFont[], libraryOpening: RefObject<string | undefined>) {
  const [fontId, setFontId] = useState(fonts[0]?.id ?? '');
  const selectedFontId = resolveBitmapFontId(fonts, fontId);
  if (selectedFontId && selectedFontId !== fontId) setFontId(selectedFontId);
  const scope = useMemo(() => ({ documentId }), [documentId]);
  const lifetime = useRef<typeof scope | undefined>(undefined);
  const intent = useRef(0);
  const [createdChoice, setCreatedChoice, createdChoiceRef] = usePointerState<{ id: string; owner: typeof scope } | undefined>(undefined);
  useLayoutEffect(() => { lifetime.current = scope; return () => { if (lifetime.current === scope) lifetime.current = undefined; }; }, [scope]);

  const selectFont = useCallback((id: string) => {
    if (lifetime.current !== scope) return;
    intent.current++; setCreatedChoice(undefined); setFontId(id);
  }, [scope, setCreatedChoice]);
  const openingChanged = useCallback((opening: string | undefined) => {
    if (lifetime.current !== scope || !opening || opening === libraryOpening.current) return;
    intent.current++; setCreatedChoice(undefined);
  }, [scope, libraryOpening, setCreatedChoice]);
  const beginCreation = useCallback((opening: string | undefined) => {
    let completed = false;
    const current = lifetime.current === scope && Boolean(opening) && opening === libraryOpening.current;
    const visit = current ? ++intent.current : intent.current;
    if (current) setCreatedChoice(undefined);
    return (id: string) => {
      if (completed) return;
      completed = true;
      if (!current || lifetime.current !== scope || intent.current !== visit || libraryOpening.current !== opening || !id) return;
      setCreatedChoice({ id, owner: scope });
    };
  }, [scope, libraryOpening, setCreatedChoice]);

  useEffect(() => {
    const choice = createdChoiceRef.current;
    if (!choice) return;
    if (choice.owner !== scope || lifetime.current !== scope) { setCreatedChoice(undefined); return; }
    if (fonts.some((entry) => entry.id === choice.id)) selectFont(choice.id);
  }, [fonts, createdChoice, createdChoiceRef, scope, selectFont, setCreatedChoice]);

  return { selectedFontId, selectFont, openingChanged, beginCreation };
}
