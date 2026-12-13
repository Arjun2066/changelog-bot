import { LINK_REFERENCE_DEFINITION_RE } from '@/constants/markdown.js';
import { FULL_CHANGELOG_RE } from '@/constants/release.js';
import { markLinesOutsideFencedCode } from '@/utils/release-markdown.js';

/** Lines of a block split into content and its trailing reference lines. */
export type TrailingReferenceSplit = {
  /** Lines before the trailing reference block. */
  body: string[];
  /** Trailing blank, link-reference, and Full Changelog lines. */
  references: string[];
};

/**
 * Remove blank lines from both ends of a block.
 * @param lines Markdown lines.
 * @returns Lines without leading or trailing blank lines.
 */
export function trimBlankEdges(lines: string[]): string[] {
  let start = 0;
  let end = lines.length;
  while (start < end && !lines[start].trim()) start += 1;
  while (end > start && !lines[end - 1].trim()) end -= 1;
  return lines.slice(start, end);
}

/**
 * Split trailing link-reference and Full Changelog lines off a block.
 * WHY: Compare links sit at the end of a release section, and file-level link
 * definitions sit after the last section. Callers keep them last instead of
 * treating them as release content.
 * @param lines Markdown lines of one section or block.
 * @returns Content lines and the trailing reference lines.
 */
export function splitTrailingReferences(
  lines: string[],
): TrailingReferenceSplit {
  const outsideFence = markLinesOutsideFencedCode(lines);
  let referenceStart = lines.length;
  while (referenceStart > 0) {
    if (!outsideFence[referenceStart - 1]) break;
    const line = lines[referenceStart - 1];
    const isReferenceLine =
      !line.trim() ||
      LINK_REFERENCE_DEFINITION_RE.test(line) ||
      FULL_CHANGELOG_RE.test(line);
    if (!isReferenceLine) break;
    referenceStart -= 1;
  }
  return {
    body: lines.slice(0, referenceStart),
    references: lines.slice(referenceStart),
  };
}
