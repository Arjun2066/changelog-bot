import { HEAD_REF } from '@/constants/git.js';
import { escapeRegExp } from '@/utils/escape.js';
import { markLinesOutsideFencedCode } from '@/utils/release-markdown.js';
import { parseVersionHeading } from '@/lib/changelog-sections.js';

const UNRELEASED_REFERENCE_RE = /^\[Unreleased\]:[ \t]+\S/;

function unreleasedReferenceIndex(lines: string[]): number {
  const outsideFence = markLinesOutsideFencedCode(lines);
  return lines.findIndex(
    (line, index) => outsideFence[index] && UNRELEASED_REFERENCE_RE.test(line),
  );
}

function encodeCompareRef(ref: string): string {
  // WHY: encodeURIComponent leaves parentheses alone, but bare Markdown link
  // destinations need them escaped, including unbalanced parentheses in refs.
  return encodeURIComponent(ref).replaceAll('(', '%28').replaceAll(')', '%29');
}

/**
 * Match a Markdown reference definition for the target release version.
 * @param version Release version without the leading `v`.
 * @returns Pattern whose first group is the definition's destination.
 */
export function versionReferencePattern(version: string): RegExp {
  return new RegExp(
    `^ {0,3}\\[[ \\t]*v${escapeRegExp(version)}[ \\t]*\\]:[ \\t]*(<[^>\\r\\n]*>|[^\\s]*)(.*)$`,
    'i',
  );
}

/**
 * Recognize the comparison URLs that changelog-bot generates.
 * @param repository Repository whose comparisons can be refreshed, when known.
 * @param release Target release whose comparisons can be refreshed, when known.
 * @returns Pattern matching old and new comparison destinations.
 */
export function releaseCompareUrlPattern(
  repository?: {
    owner: string;
    repo: string;
  },
  release?: {
    version: string;
    prevRef: string;
    releaseRef: string;
  },
): RegExp {
  const slug = repository
    ? escapeRegExp(`${repository.owner}/${repository.repo}`)
    : '[^/\\s]+/[^/\\s]+';
  const ref = '[^\\s<>?#]+';
  let range = `${ref}\\.\\.\\.${ref}`;
  if (release) {
    const refAlternatives = (refs: string[]) =>
      [...new Set(refs.flatMap((ref) => [ref, encodeCompareRef(ref)]))]
        .map(escapeRegExp)
        .join('|');
    const endpoints = refAlternatives([
      release.releaseRef,
      `v${release.version}`,
      release.version,
    ]);
    const bases = refAlternatives([release.prevRef]);
    // WHY: Older HEAD runs can leave a moving ref or an earlier SHA. Require
    // the same base for those ambiguous endpoints so custom ranges stay put.
    range = `(?:${ref}\\.\\.\\.(?:${endpoints})|(?:${bases})\\.\\.\\.(?:HEAD|[a-f0-9]{7,40}))`;
  }
  return new RegExp(`^<?https://github\\.com/${slug}/compare/${range}>?$`, 'i');
}

/**
 * Match references to a version label beyond the version heading itself.
 * @param content Markdown in document order.
 * @param version Release version without the leading `v`.
 * @returns True when prose may need the version's reference definition.
 */
export function usesReleaseReference(
  content: string,
  version: string,
): boolean {
  const label = escapeRegExp(`v${version}`);
  const referenceUse = new RegExp(
    String.raw`(?<!\\)\[[ \t]*${label}[ \t]*\](?![:(]|\[[^\]\r\n]+\])`,
    'i',
  );
  const lines = content.split('\n');
  const outsideFence = markLinesOutsideFencedCode(lines);
  return lines.some((line, index) => {
    if (!outsideFence[index]) return false;
    const heading = parseVersionHeading(line, version);
    return referenceUse.test(heading ? heading.suffix : line);
  });
}

/**
 * Remove generated version definitions wherever older changelogs placed them.
 * @param content Existing changelog or provider context.
 * @param version Release version without the leading `v`.
 * @param compareUrl Pattern identifying the current repository's comparisons.
 * @returns Changelog with generated definitions for this version omitted.
 */
export function stripReleaseCompareReferences(
  content: string,
  version: string,
  compareUrl: RegExp,
): string {
  const reference = versionReferencePattern(version);
  const lines = content.split('\n');
  const outsideFence = markLinesOutsideFencedCode(lines);
  const removed = new Set<number>();
  for (const [index, line] of lines.entries()) {
    if (!outsideFence[index]) continue;
    const [, destination, suffix] = reference.exec(line.trimEnd()) ?? [];
    // WHY: Titles and non-comparison destinations can be handwritten content.
    if (!destination || suffix || !compareUrl.test(destination)) continue;
    removed.add(index);
    // WHY: If the definition occupied its own paragraph, retain just its
    // following separator so a reference-only release is stable on rerun.
    if (
      outsideFence[index - 1] &&
      !lines[index - 1].trim() &&
      !lines[index + 1]?.trim()
    ) {
      removed.add(index - 1);
    }
  }
  return lines.filter((_, index) => !removed.has(index)).join('\n');
}

/**
 * Ensure compare/unreleased link definitions exist or are updated at the bottom.
 * Appends the `compareLine` and optionally the `unreleasedLine` when absent.
 * @param content Changelog text to modify.
 * @param compareLine Compare link definition for the current release.
 * @param unreleasedLine Optional Unreleased compare link definition.
 * @returns Updated changelog content with link definitions ensured.
 */
export function updateCompareLinks(
  content: string,
  compareLine?: string,
  unreleasedLine?: string,
): string {
  let updatedContent = content;

  // Helper: does a line exist (ignoring trailing whitespace differences)?
  const containsLine = (line: string): boolean => {
    const lineRegExp = new RegExp(`^${escapeRegExp(line)}\\s*$`, 'm');
    return lineRegExp.test(updatedContent);
  };

  if (compareLine && !containsLine(compareLine)) {
    updatedContent = `${updatedContent.trim()}\n\n${compareLine}\n`;
  }

  if (unreleasedLine) {
    // WHY: Use a broad pattern to replace any existing Unreleased definition,
    // independent of exact URL or whitespace differences.
    const lines = updatedContent.split('\n');
    const index = unreleasedReferenceIndex(lines);
    if (index >= 0) {
      lines[index] = unreleasedLine + (lines[index].endsWith('\r') ? '\r' : '');
      updatedContent = lines.join('\n');
    } else if (!containsLine(unreleasedLine)) {
      updatedContent = `${updatedContent.trim()}\n\n${unreleasedLine}\n`;
    }
  }
  return updatedContent;
}

/**
 * Build compare and unreleased link definitions for a version.
 * Leaves updating/inserting to the caller via `updateCompareLinks`.
 * @param opts.owner GitHub owner/org name.
 * @param opts.repo Repository name.
 * @param opts.prevTag Previous tag or ref used as compare base.
 * @param opts.releaseRef Current release ref or tag (e.g., a SHA or tag).
 * @param opts.version Version string without leading "v".
 * @param opts.existing Current changelog content to inspect for Unreleased.
 * @returns Release comparison URL, reference definition, and optional Unreleased definition.
 */
export function ensureCompareLinks(opts: {
  owner: string;
  repo: string;
  prevTag: string;
  releaseRef: string;
  version: string;
  existing: string;
}) {
  const { owner, repo, prevTag, releaseRef, version, existing } = opts;
  const base = `https://github.com/${owner}/${repo}`;
  const compareUrl = `${base}/compare/${encodeCompareRef(prevTag)}...${encodeCompareRef(releaseRef)}`;
  const compareLine = `[v${version}]: ${compareUrl}`;

  const hasUnreleased = unreleasedReferenceIndex(existing.split('\n')) >= 0;
  let unreleasedLine: string | undefined;
  if (hasUnreleased && releaseRef !== HEAD_REF) {
    unreleasedLine = `[Unreleased]: ${base}/compare/${releaseRef}...${HEAD_REF}`;
  }

  return {
    compareLine,
    compareUrl,
    unreleasedLine,
  };
}
