export function menuFocusIndex(
  key: string,
  currentIndex: number,
  count: number,
): number | undefined {
  if (count <= 0) return undefined;
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  if (key === 'ArrowDown') return currentIndex < 0 ? 0 : (currentIndex + 1) % count;
  if (key === 'ArrowUp') return currentIndex < 0 ? count - 1 : (currentIndex - 1 + count) % count;
  return undefined;
}

export interface MenuTypeaheadState {
  query: string;
  at: number;
}

export function menuTypeahead(
  key: string,
  currentIndex: number,
  labels: readonly string[],
  previous: MenuTypeaheadState,
  now: number,
): { index: number | undefined; state: MenuTypeaheadState } | undefined {
  // Question mark belongs to the shortcut guide on noneditable controls.
  if (key === '?' || [...key].length !== 1 || !key.trim() || /\p{C}/u.test(key)) return undefined;
  const character = key.normalize('NFC').toLowerCase();
  const continuing = now >= previous.at && now - previous.at <= 700 && previous.query.length < 128;
  let query = continuing ? previous.query + character : character;
  if ([...query].every((value) => value === character)) query = character;
  const names = labels.map((label) => label.trimStart().normalize('NFC').toLowerCase());
  const find = (prefix: string, includeCurrent: boolean) => {
    const start = currentIndex < 0 ? 0 : currentIndex + (includeCurrent ? 0 : 1);
    for (let offset = 0; offset < names.length; offset += 1) {
      const index = (start + offset) % names.length;
      if (names[index].startsWith(prefix)) return index;
    }
    return undefined;
  };
  let index = find(query, query !== character);
  if (index === undefined && query !== character) {
    query = character;
    index = find(query, false);
  }
  return { index, state: { query, at: now } };
}
