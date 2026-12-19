import { CONVENTIONAL_PREFIX_RE } from '@/constants/conventional.js';

/**
 * Remove Conventional Commit type/scope prefixes from a title.
 * @param input Title that may start with `type(scope):`.
 * @returns Title without the conventional prefix.
 */
export function stripConventionalPrefix(input: string): string {
  return input.replace(CONVENTIONAL_PREFIX_RE, '').trim();
}

/**
 * Normalize a title for fuzzy matching by removing a Conventional Commit
 * prefix, lowercasing, and replacing runs outside `a-z` and `0-9` with one
 * space before trimming. Non-ASCII characters are not transliterated, so a
 * title may normalize to an empty string, and different titles may collide.
 * @param input Raw title text.
 * @returns Normalized title suitable for fuzzy matching.
 */
export function normalizeTitle(input: string): string {
  return stripConventionalPrefix(input)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}
