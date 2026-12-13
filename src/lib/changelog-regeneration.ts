import { FULL_CHANGELOG_RE } from '@/constants/release.js';
import {
  releaseCompareUrlPattern,
  versionReferencePattern,
} from '@/lib/changelog-links.js';
import { parseVersionHeading } from '@/lib/changelog-sections.js';
import {
  splitTrailingReferences,
  trimBlankEdges,
} from '@/utils/markdown-lines.js';
import { filterOutsideFencedCode } from '@/utils/release-markdown.js';

const TRAILING_CARRIAGE_RETURN_RE = /\r$/;

/**
 * Check whether a line is reference metadata the generator rewrites on every
 * run: the version's compare-link definition or a Full Changelog line.
 */
function isGeneratedReferenceLine(
  line: string,
  compareReferenceRegExp: RegExp,
  compareUrl: RegExp,
): boolean {
  const [, destination, suffix] =
    compareReferenceRegExp.exec(line.trimEnd()) ?? [];
  const fullChangelog = FULL_CHANGELOG_RE.exec(line)?.[1];
  return (
    (Boolean(destination) && !suffix && compareUrl.test(destination)) ||
    (fullChangelog !== undefined && compareUrl.test(fullChangelog))
  );
}

/**
 * Reduce a release section to the content that regeneration must not change.
 * WHY: Generated link metadata and the heading link style can change on reruns.
 * Trailing link definitions belong to the file when the section is last.
 * Only CRLF endings and blank lines at the section edges are normalized:
 * internal blank lines (tight vs. loose lists), indentation, and trailing
 * spaces (hard line breaks) change the rendered Markdown, so they must match.
 */
function normalizeReleaseContent(
  section: string,
  version: string,
  compareUrl: RegExp,
): string[] {
  const compareReferenceRegExp = versionReferencePattern(version);
  const lines = section
    .split('\n')
    .map((line) => line.replace(TRAILING_CARRIAGE_RETURN_RE, ''));
  const content = trimBlankEdges(
    filterOutsideFencedCode(
      splitTrailingReferences(lines).body,
      (line) =>
        !isGeneratedReferenceLine(line, compareReferenceRegExp, compareUrl),
    ),
  );
  const heading = parseVersionHeading(content[0] ?? '', version);
  if (
    heading &&
    !heading.hasCustomLink &&
    (heading.destination === undefined || compareUrl.test(heading.destination))
  ) {
    content[0] = `${heading.prefix}v${version}${heading.suffix}`;
  }
  return content;
}

/**
 * Check whether an existing release section has the same content as a newly
 * generated one, ignoring generated comparison links, CRLF endings, and
 * blank lines at the section edges.
 * Background: Without provenance markers, handwritten and generated entries
 * cannot be told apart, so any substantive difference is unsafe to overwrite.
 * @param existingSection Section currently in the changelog.
 * @param generatedSection Newly generated section for the same version.
 * @param version Release version without the leading `v`.
 * @param compareUrl Pattern identifying generated comparisons.
 * @returns True when replacing the existing section loses no content.
 */
export function isEquivalentReleaseSection(
  existingSection: string,
  generatedSection: string,
  version: string,
  compareUrl = releaseCompareUrlPattern(),
): boolean {
  const existingContent = normalizeReleaseContent(
    existingSection,
    version,
    compareUrl,
  );
  const generatedContent = normalizeReleaseContent(
    generatedSection,
    version,
    compareUrl,
  );
  return (
    existingContent.length === generatedContent.length &&
    existingContent.every(
      (line, lineIndex) => line === generatedContent[lineIndex],
    )
  );
}

/**
 * Carry an existing section's trailing link definitions over to the section
 * that replaces it.
 * WHY: When the release is the last section, its match runs to the end of the
 * file and includes file-level definitions such as `[Unreleased]: ...`.
 * Replacing it must keep them; only generated reference lines are rewritten.
 * @param generatedSection Newly generated section.
 * @param existingSection Section being replaced.
 * @param version Release version without the leading `v`.
 * @param compareUrl Pattern identifying generated comparisons.
 * @returns Generated section followed by the preserved definitions.
 */
export function keepTrailingReferences(
  generatedSection: string,
  existingSection: string,
  version: string,
  compareUrl = releaseCompareUrlPattern(),
): string {
  const compareReferenceRegExp = versionReferencePattern(version);
  const generatedReferences = new Set(
    splitTrailingReferences(generatedSection.split('\n')).references,
  );
  // WHY: Blank lines between retained blocks keep definitions from being
  // absorbed into the preceding Full Changelog paragraph.
  const keptReferences = trimBlankEdges(
    splitTrailingReferences(existingSection.split('\n')).references.filter(
      (line) =>
        !line.trim() ||
        (!generatedReferences.has(
          line.replace(TRAILING_CARRIAGE_RETURN_RE, ''),
        ) &&
          !isGeneratedReferenceLine(line, compareReferenceRegExp, compareUrl)),
    ),
  );
  if (!keptReferences.length) return generatedSection;
  return `${generatedSection.trimEnd()}\n\n${keptReferences.join('\n')}\n`;
}
