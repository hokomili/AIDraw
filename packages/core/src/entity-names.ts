function fitName(source: string, available: number): string {
  return source.length <= available
    ? source
    : `${source.slice(0, available - 1).replace(/[\uD800-\uDBFF]$/u, '')}…`;
}

/** Preserve an action's fixed label while fitting a valid source name into the entity limit. */
export function generatedEntityName(source: string, { prefix = '', suffix = '' }: { prefix?: string; suffix?: string } = {}): string {
  const available = 200 - prefix.length - suffix.length;
  if (available < 1) throw new Error('Generated name affixes leave no room for the source name.');
  return `${prefix}${fitName(source, available)}${suffix}`;
}

/** Keep both source labels visible, using the space a shorter label does not need. */
export function joinedEntityName(first: string, second: string): string {
  const available = 200 - ' + '.length;
  const secondLength = Math.min(second.length, Math.max(Math.floor(available / 2), available - first.length));
  return `${fitName(first, available - secondLength)} + ${fitName(second, secondLength)}`;
}
