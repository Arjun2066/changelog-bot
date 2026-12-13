import { UNRELEASED_ANCHOR } from '@/constants/changelog.js';
import { escapeRegExp } from '@/utils/escape.js';
import { markLinesOutsideFencedCode } from '@/utils/release-markdown.js';

const H2_LINE_RE = /^ {0,3}##[ \t]+/;

/** Heading text surrounding the version label and its optional inline link. */
type VersionHeading = {
  prefix: string;
  destination?: string;
  hasCustomLink: boolean;
  suffix: string;
};

/**
 * Read the release heading for a specific version in any supported style.
 * @param line Changelog heading or other Markdown line.
 * @param version Release version without the leading `v`.
 * @returns Heading parts, or undefined when the version does not match.
 */
export function parseVersionHeading(
  line: string,
  version: string,
): VersionHeading | undefined {
  const label = `${/^\d/.test(version) ? 'v?' : 'v'}${escapeRegExp(version)}`;
  const destination = String.raw`<[^>\r\n]*>|(?:\\.|[^()\\\s]|\([^()\s]*\))*`;
  const title = String.raw`(?:[ \t]+(?:"[^"]*"|'[^']*'|\([^)]*\)))?`;
  // WHY: Recognize custom reference labels and nested inline links so a
  // heading whose destination we cannot refresh still prevents duplication.
  const customLink = String.raw`\[(?:\\.|[^\]\\\r\n])*\]|\([^\r\n]*\)`;
  const match = new RegExp(
    String.raw`^(?<prefix> {0,3}##[ \t]+)(?:\[(?<label>${label})\](?:\((?<destination>(?:${destination})${title})\)|(?<customLink>${customLink}))?|${label})(?<suffix>[ \t][^\r\n]*)?\r?$`,
  ).exec(line);
  if (!match?.groups) return undefined;
  const {
    prefix,
    label: headingLabel,
    destination: headingDestination,
    customLink: headingLink,
    suffix,
  } = match.groups;
  // WHY: An unprefixed reference heading can resolve through an authored
  // label such as [1.2.3], which the generated [v1.2.3] definition never owns.
  const hasCustomLink =
    (headingLabel === version && headingDestination === undefined) ||
    Boolean(
      headingLink &&
      headingLink !== '[]' &&
      headingLink.toLowerCase() !== `[${headingLabel}]`.toLowerCase(),
    );
  return {
    prefix,
    destination: headingDestination,
    hasCustomLink,
    suffix: suffix ?? '',
  };
}

function collectChangelogHeadings(content: string) {
  const lines = content.split('\n');
  const outsideFence = markLinesOutsideFencedCode(lines);
  const headings: { line: string; start: number }[] = [];
  let offset = 0;
  for (const [lineIndex, line] of lines.entries()) {
    if (outsideFence[lineIndex] && H2_LINE_RE.test(line)) {
      headings.push({ line: line.replace(/\r$/, ''), start: offset });
    }
    offset += line.length + 1;
  }
  return headings.map((heading, index) => ({
    ...heading,
    end: headings[index + 1]?.start ?? content.length,
  }));
}

/**
 * Resolve the heading a new release section is inserted below.
 * @param anchor Requested anchor line.
 * @returns The anchor when it is an H2 heading, otherwise the Unreleased anchor.
 */
export function resolveInsertAnchor(anchor: string): string {
  return H2_LINE_RE.test(anchor) ? anchor : UNRELEASED_ANCHOR;
}

/**
 * Insert a rendered section below the given anchor heading, or near the top when absent.
 * If `anchor` is not an H2 heading ("## "), it falls back to the conventional
 * Unreleased anchor to avoid placing content under an unintended line.
 * @param changelog Existing changelog text.
 * @param anchor Heading text to insert below (e.g., "## [v1.2.3] - 2025-01-01").
 * @param newSection Section content to insert; outer blank lines are trimmed.
 * @returns Updated changelog with the section inserted at the intended position.
 */
export function insertSection(
  changelog: string,
  anchor: string,
  newSection: string,
): string {
  const safeAnchor = resolveInsertAnchor(anchor);

  // Normalize the new section: trim outer blank lines to avoid piling up
  const normalizedSection = newSection.trim();

  const headings = collectChangelogHeadings(changelog);
  const anchorMatch = headings.find(
    (heading) => heading.line.trimEnd() === safeAnchor.trimEnd(),
  );
  if (anchorMatch) {
    // WHY: The Unreleased heading stays above the new section. An explicit
    // release anchor includes its body, which must stay attached to it.
    const insertIndex =
      safeAnchor.trimEnd() === UNRELEASED_ANCHOR
        ? anchorMatch.start + anchorMatch.line.length
        : anchorMatch.end;
    const beforeAnchor = changelog
      .slice(0, insertIndex)
      .replace(/(?:\r?\n)+$/, '');
    const afterAnchor = changelog.slice(insertIndex).replace(/^(?:\r?\n)+/, '');
    return `${beforeAnchor}\n\n${normalizedSection}\n\n${afterAnchor}`;
  }

  // If anchor not found, attempt to preserve a header block (e.g. "# Changelog")
  const firstHeading = headings[0];
  if (firstHeading) {
    const header = changelog
      .slice(0, firstHeading.start)
      .replace(/^\n+/, '')
      .trimEnd();
    return [header, normalizedSection, changelog.slice(firstHeading.start)]
      .filter(Boolean)
      .join('\n\n');
  }

  const existingContent = changelog.replace(/^\n+/, '');
  // No "## " sections yet; treat entire existing content as header block if present
  if (existingContent.trim() !== '') {
    return `${existingContent.trimEnd()}\n\n${normalizedSection}\n`;
  }

  // Fallback: prepend at the very top
  return `${normalizedSection}\n\n${existingContent}`;
}

/**
 * Detect duplicate release headings like "## [v1.2.3]" within the content.
 * WHY: Count H2 headings only. The compare-link definition "[v1.2.3]: ..."
 * repeats the label, so counting every label treated a single release as a
 * duplicate and removed it.
 * @param content Changelog text to scan.
 * @param version Semantic version string without leading "v".
 * @returns True when the version heading appears more than once.
 */
export function hasDuplicateVersion(content: string, version: string): boolean {
  return findVersionSections(content, version).length > 1;
}

/**
 * Check if a section heading for a version exists, e.g., "## [v1.2.3]".
 * @param content Changelog text to scan.
 * @param version Semantic version string without leading "v".
 * @returns True when the heading exists.
 */
export function hasSection(content: string, version: string): boolean {
  return findVersionSections(content, version).length > 0;
}

function findVersionHeadings(content: string, version: string) {
  return collectChangelogHeadings(content).filter((heading) =>
    parseVersionHeading(heading.line, version),
  );
}

/**
 * Find every section for a version, from its heading to the next version
 * heading or end of content.
 * @param content Changelog text to scan.
 * @param version Version (no leading "v").
 * @returns Matching sections in document order.
 */
export function findVersionSections(
  content: string,
  version: string,
): string[] {
  return findVersionHeadings(content, version).map(({ start, end }) =>
    content.slice(start, end),
  );
}

/**
 * Replace a specific version section with new content.
 * Section is matched from the heading line until the next version heading or end.
 * @param content Changelog text to modify.
 * @param version Version (no leading "v").
 * @param newSection Replacement section text; outer blank lines are trimmed.
 * @returns Updated changelog with the target section replaced.
 */
export function replaceSection(
  content: string,
  version: string,
  newSection: string,
): string {
  const [heading] = findVersionHeadings(content, version);
  if (!heading) return content;
  const section = content.slice(heading.start, heading.end);
  // WHY: Keep the blank lines separating this section from the next one.
  const separator = section.slice(section.trimEnd().length);
  return `${content.slice(0, heading.start)}${newSection.trim()}${separator}${content.slice(heading.end)}`;
}

/**
 * Remove all sections that match the given version.
 * Useful when a version appears multiple times and needs deduplication.
 * @param content Changelog text to modify.
 * @param version Version (no leading "v").
 * @returns Content with all matching sections removed and spacing normalized.
 */
export function removeAllSections(content: string, version: string): string {
  let updated = content;
  for (const { start, end } of findVersionHeadings(
    content,
    version,
  ).reverse()) {
    updated = updated.slice(0, start) + updated.slice(end);
  }
  return updated.replace(/\n{3,}/g, '\n\n').trimStart();
}
