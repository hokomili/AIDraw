/** Preserve an action's fixed label while fitting a valid source name into the entity limit. */
export function generatedEntityName(source: string, { prefix = '', suffix = '' }: { prefix?: string; suffix?: string } = {}): string {
  const available = 200 - prefix.length - suffix.length;
  if (available < 1) throw new Error('Generated name affixes leave no room for the source name.');
  const name = source.length <= available
    ? source
    : `${source.slice(0, available - 1).replace(/[\uD800-\uDBFF]$/u, '')}…`;
  return `${prefix}${name}${suffix}`;
}
