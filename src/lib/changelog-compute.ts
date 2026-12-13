import { UNRELEASED_ANCHOR } from '@/constants/changelog.js';
import { ChangelogConflictError } from '@/lib/errors.js';
import { updateCompareLinks } from '@/lib/changelog-links.js';
import {
  isEquivalentReleaseSection,
  keepTrailingReferences,
} from '@/lib/changelog-regeneration.js';
import {
  findVersionSections,
  insertSection,
  replaceSection,
  resolveInsertAnchor,
} from '@/lib/changelog-sections.js';
import { insertReleaseBelowUnreleased } from '@/lib/changelog-unreleased.js';

/** Inputs for computing the next changelog content. */
export type ComputeChangelogOptions = {
  /** Release version without the leading `v`. */
  version: string;
  /** Generated release section, starting with its H2 heading. */
  newSection: string;
  /** Heading to insert a new release below. */
  insertAfterAnchor?: string;
  /** Compare-link definition to append, if any. */
  compareLine?: string;
  /** Unreleased compare-link definition to update, if any. */
  unreleasedLine?: string;
  /** Pattern identifying generated comparisons for the current repository. */
  compareUrlPattern?: RegExp;
};

/**
 * How the release section was applied.
 * - `inserted`: the version was new and its section was added.
 * - `unchanged`: the version existed with equivalent content and was
 *   refreshed (only generated reference metadata may differ).
 * - `conflict`: the version existed with different content; nothing changed.
 */
export type ChangelogComputeStatus = 'inserted' | 'unchanged' | 'conflict';

/** Result of computing the next changelog content. */
export type ChangelogComputeResult = {
  /** How the release section was applied. */
  status: ChangelogComputeStatus;
  /** Updated changelog, or the input unchanged on conflict. */
  changelog: string;
};

/**
 * Build the message for a release that cannot be safely regenerated.
 * @param version Release version without the leading `v`.
 * @returns Actionable error message.
 */
export function formatChangelogConflict(version: string): string {
  return [
    `Cannot safely regenerate v${version}: the existing release section differs from the newly generated content.`,
    'It may contain handwritten entries (for example, entries moved from [Unreleased]) or manual edits, which regeneration would overwrite.',
    `The changelog was left unchanged. Update or remove the v${version} section manually to regenerate it.`,
  ].join('\n');
}

/**
 * Compute the next changelog content deterministically from inputs.
 * WHY: Keep I/O out of core logic so dry-runs and tests remain pure/idempotent.
 * An existing version is only replaced when its content is equivalent to the
 * generated section; otherwise the result is a conflict and the input is
 * returned unchanged, so user-authored content never disappears silently.
 * @param current Existing changelog text.
 * @param options Operation parameters.
 * @returns Application status and the resulting changelog.
 */
export function computeChangelogResult(
  current: string,
  options: ComputeChangelogOptions,
): ChangelogComputeResult {
  const {
    version,
    newSection,
    insertAfterAnchor = UNRELEASED_ANCHOR,
    compareLine,
    unreleasedLine,
    compareUrlPattern,
  } = options;

  const sections = findVersionSections(current, version);
  // WHY: Duplicate sections may each hold handwritten content the equivalence
  // check ignores (e.g. trailing link definitions), so collapsing them could
  // lose it. Leave cleanup to the user instead.
  if (sections.length > 1) {
    return { status: 'conflict', changelog: current };
  }

  const [existingSection] = sections;
  // WHY: A bare heading at EOF may be an unfinished handwritten section.
  if (
    existingSection !== undefined &&
    (!existingSection.includes('\n') ||
      !isEquivalentReleaseSection(
        existingSection,
        newSection,
        version,
        compareUrlPattern,
      ))
  ) {
    return { status: 'conflict', changelog: current };
  }

  let next = current;
  if (existingSection !== undefined) {
    next = replaceSection(
      next,
      version,
      keepTrailingReferences(
        newSection,
        existingSection,
        version,
        compareUrlPattern,
      ),
    );
  } else {
    // WHY: Handwritten Unreleased entries belong to this release (Keep a
    // Changelog); plain insertion would push them below the new section.
    const mergedChangelog =
      resolveInsertAnchor(insertAfterAnchor) === UNRELEASED_ANCHOR
        ? insertReleaseBelowUnreleased(next, newSection)
        : null;
    next =
      mergedChangelog ?? insertSection(next, insertAfterAnchor, newSection);
  }

  return {
    status: existingSection === undefined ? 'inserted' : 'unchanged',
    changelog: updateCompareLinks(next, compareLine, unreleasedLine),
  };
}

/**
 * Compute the next changelog content, failing on unsafe regeneration.
 * @param current Existing changelog text.
 * @param options Operation parameters.
 * @returns Updated changelog.
 * @throws ChangelogConflictError when an existing version section differs
 *   from the generated section.
 */
export function computeChangelog(
  current: string,
  options: ComputeChangelogOptions,
): string {
  const result = computeChangelogResult(current, options);
  if (result.status === 'conflict') {
    throw new ChangelogConflictError(formatChangelogConflict(options.version));
  }
  return result.changelog;
}
