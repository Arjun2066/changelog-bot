import {
  ensureCompareLinks,
  releaseCompareUrlPattern,
  stripReleaseCompareReferences,
  usesReleaseReference,
  versionReferencePattern,
} from '@/lib/changelog-links.js';
import {
  computeChangelogResult,
  type ChangelogComputeStatus,
} from '@/lib/changelog-compute.js';
import type { LLMOutput } from '@/types/llm.js';
import { postprocessSection } from '@/utils/section-postprocess.js';
import { sanitizeLLMOutput } from '@/utils/sanitize.js';
import {
  closeUnterminatedFence,
  filterOutsideFencedCode,
  markLinesOutsideFencedCode,
} from '@/utils/release-markdown.js';
import { parseVersionHeading } from '@/lib/changelog-sections.js';
import { FULL_CHANGELOG_RE } from '@/constants/release.js';
import {
  DEFAULT_FULL_CHANGELOG,
  DEFAULT_HEADING_LINK_STYLE,
} from '@/constants/changelog.js';
import type { CliOptions } from '@/schema/cli.js';

type TitleToPrMap = Record<string, number>;

/** Controls the generated release's comparison links. */
type ReleaseLinkPresentation = Partial<
  Pick<CliOptions, 'headingLinkStyle' | 'fullChangelog'>
>;

/** Inputs required to finalize the generated changelog section. */
export type FinalizeChangelogUpdateParams = {
  /** Repository owner or org. */
  owner: string;
  /** Repository name. */
  repo: string;
  /** Release version without the leading `v`. */
  version: string;
  /** Previous ref used for compare links. */
  prevRef: string;
  /** Current release ref or tag. */
  releaseRef: string;
  /** Existing changelog content before the update. */
  existing: string;
  /** Structured LLM output to normalize and apply. */
  llm: LLMOutput;
  /** Title to PR number mapping used for section post-processing. */
  titleToPr: TitleToPrMap;
  /** Presentation of comparison links in the new release. */
  presentation?: ReleaseLinkPresentation;
};

/** Finalized changelog artifacts ready for printing or writing to disk. */
export type FinalizeChangelogUpdateResult = {
  /** Sanitized LLM output after section post-processing. */
  llm: LLMOutput;
  /** Updated changelog content, or the existing content on conflict. */
  updated: string;
  /** How the release section was applied to the changelog. */
  status: ChangelogComputeStatus;
};

function renderReleaseLinks(
  sectionMarkdown: string,
  version: string,
  compareLine: string,
  compareUrl: string,
  presentation: ReleaseLinkPresentation,
  keepReference: boolean,
): string {
  const {
    headingLinkStyle = DEFAULT_HEADING_LINK_STYLE,
    fullChangelog = DEFAULT_FULL_CHANGELOG,
  } = presentation;
  const referencePattern = versionReferencePattern(version);
  const lines = filterOutsideFencedCode(
    sectionMarkdown.split('\n'),
    (line) =>
      !referencePattern.test(line.trimEnd()) && !FULL_CHANGELOG_RE.test(line),
  );
  const headingIndex = lines.findIndex((line) => Boolean(line.trim()));
  const heading = parseVersionHeading(lines[headingIndex] ?? '', version);
  if (heading) {
    const label = `v${version}`;
    const headingLabel = {
      reference: `[${label}]`,
      inline: `[${label}](${compareUrl})`,
      plain: label,
    }[headingLinkStyle];
    lines[headingIndex] = `${heading.prefix}${headingLabel}${heading.suffix}`;
  }

  const footer = [
    ...(headingLinkStyle === 'reference' || keepReference ? [compareLine] : []),
    ...(fullChangelog ? [`**Full Changelog**: ${compareUrl}`] : []),
  ];
  const section = closeUnterminatedFence(lines.join('\n')).replace(
    /(?:\r?\n[ \t]*)+$/,
    '',
  );
  // WHY: CommonMark cannot start a reference definition in a paragraph or list
  // item. A blank line separates the footer from the preceding content.
  return footer.length
    ? `${section}\n\n${footer.join('\n')}\n`
    : `${section}\n`;
}

/**
 * Sanitize the generated release section and compute the next changelog content.
 * WHY: Keeping post-processing and compare-link logic in one pure function
 * makes the CLI orchestration easier to read and easier to test.
 * @param params Existing changelog state and generated section metadata.
 * @returns Sanitized LLM output and the fully updated changelog text.
 */
export function finalizeChangelogUpdate(
  params: FinalizeChangelogUpdateParams,
): FinalizeChangelogUpdateResult {
  const {
    owner,
    repo,
    version,
    prevRef,
    releaseRef,
    existing,
    titleToPr,
    presentation = {},
  } = params;

  const finalizedLlm = sanitizeLLMOutput(params.llm) as LLMOutput;
  const section = postprocessSection(
    finalizedLlm.new_section_markdown,
    titleToPr,
    { owner, repo },
  );

  const { compareLine, compareUrl, unreleasedLine } = ensureCompareLinks({
    owner,
    repo,
    prevTag: prevRef,
    releaseRef,
    version,
    existing,
  });

  const needsSectionReference = usesReleaseReference(section, version);
  const render = (keepReference: boolean) =>
    renderReleaseLinks(
      section,
      version,
      compareLine,
      compareUrl,
      presentation,
      keepReference,
    );
  finalizedLlm.new_section_markdown = render(needsSectionReference);

  const compareUrlPattern = releaseCompareUrlPattern(
    { owner, repo },
    { version, prevRef, releaseRef },
  );
  const existingWithoutGeneratedReferences = stripReleaseCompareReferences(
    existing,
    version,
    compareUrlPattern,
  );
  // WHY: Another release can link to the target version through its reference
  // definition. Keep the definition in the full file when prose still needs it.
  const needsExistingReference =
    existing !== existingWithoutGeneratedReferences &&
    usesReleaseReference(existing, version);
  const referenceHeading =
    (presentation.headingLinkStyle ?? DEFAULT_HEADING_LINK_STYLE) ===
    'reference';
  if (referenceHeading || needsSectionReference || needsExistingReference) {
    const existingLines = existingWithoutGeneratedReferences.split('\n');
    const outsideFence = markLinesOutsideFencedCode(existingLines);
    const reference = versionReferencePattern(version);
    // WHY: CommonMark uses the first definition for a label. Reusing the label
    // would either override a handwritten link or link the heading to its URL.
    if (
      existingLines.some(
        (line, index) => outsideFence[index] && reference.test(line.trimEnd()),
      )
    ) {
      return { llm: finalizedLlm, updated: existing, status: 'conflict' };
    }
  }
  // WHY: Report a conflict instead of throwing. Callers may finalize again
  // after WHY enrichment, and only the final pass decides whether it fails.
  const { status, changelog } = computeChangelogResult(
    existingWithoutGeneratedReferences,
    {
      version,
      newSection:
        needsExistingReference && !referenceHeading && !needsSectionReference
          ? render(true)
          : finalizedLlm.new_section_markdown,
      insertAfterAnchor: finalizedLlm.insert_after_anchor!,
      unreleasedLine,
      compareUrlPattern,
    },
  );

  return {
    llm: finalizedLlm,
    updated: status === 'conflict' ? existing : changelog,
    status,
  };
}
