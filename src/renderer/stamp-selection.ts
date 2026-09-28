export type ReusableStampChoice = { kind: 'builtin' } | { kind: 'saved'; id: string } | undefined;

export function resolveReusableStamp<T extends { id: string }>(stamps: readonly T[], choice: ReusableStampChoice): T | undefined {
  if (choice?.kind === 'builtin') return undefined;
  return (choice?.kind === 'saved' ? stamps.find((stamp) => stamp.id === choice.id) : undefined) ?? stamps[0];
}

export function reusableStampOptionValue(id: string | undefined): string {
  return id === undefined ? 'builtin' : `saved:${id}`;
}

export function reusableStampChoiceFromValue(value: string): ReusableStampChoice {
  if (value === 'builtin') return { kind: 'builtin' };
  return value.startsWith('saved:') ? { kind: 'saved', id: value.slice('saved:'.length) } : undefined;
}
