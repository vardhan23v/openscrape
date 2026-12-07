/**
 * Deterministic, bounded text diff for change tracking.
 *
 * This is intentionally a simple common-prefix/suffix diff rather than a
 * full Myers implementation: it is linear-ish, predictable, and never
 * pretends to judge whether a change is "meaningful".
 */
export function createTextDiff(
  previous: string,
  next: string,
  maxChars: number,
): string {
  if (previous === next) return "";
  const previousLines = previous.split("\n");
  const nextLines = next.split("\n");

  let prefix = 0;
  const maxPrefix = Math.min(previousLines.length, nextLines.length);
  while (prefix < maxPrefix && previousLines[prefix] === nextLines[prefix]) prefix += 1;

  let suffix = 0;
  const maxSuffix = Math.min(previousLines.length, nextLines.length) - prefix;
  while (
    suffix < maxSuffix &&
    previousLines[previousLines.length - 1 - suffix] === nextLines[nextLines.length - 1 - suffix]
  ) {
    suffix += 1;
  }

  const removed = previousLines.slice(prefix, previousLines.length - suffix);
  const added = nextLines.slice(prefix, nextLines.length - suffix);
  const header = `@@ -${prefix + 1},${removed.length} +${prefix + 1},${added.length} @@`;
  const lines = [
    header,
    ...removed.map((line) => `-${line}`),
    ...added.map((line) => `+${line}`),
  ];
  const diff = lines.join("\n");
  if (diff.length <= maxChars) return diff;
  return `${diff.slice(0, maxChars)}\n… diff truncated at ${maxChars} characters`;
}
