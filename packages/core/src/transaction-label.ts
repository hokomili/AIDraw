/** Bound generated display text without changing the authored entity or operation. */
export function generatedTransactionLabel(label: string): string {
  if (label.length <= 200) return label;
  // Reserve one code unit for the ellipsis; never split a surrogate pair.
  const prefix = label.slice(0, 199).replace(/[\uD800-\uDBFF]$/u, '');
  return `${prefix}…`;
}
