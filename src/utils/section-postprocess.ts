import { removeMergedPRs } from '@/utils/remove-merged-prs.js';
import { attachPrNumbers } from '@/utils/attach-pr.js';
import { isDependencyUpdateTitle } from '@/utils/dependency-update.js';
import {
  SECTION_BREAKING_CHANGES,
  SECTION_CHANGED,
  SECTION_CHORE,
  SECTION_ORDER,
} from '@/constants/changelog.js';
import { BULLET_PREFIX_RE } from '@/constants/markdown.js';
import {
  appendUniqueBulletLines,
  hasMeaningfulMarkdownContent,
  renderMarkdownSections,
  splitMarkdownSections,
  type MarkdownSectionBlock,
} from '@/utils/markdown-sections.js';
import { markLinesOutsideFencedCode } from '@/utils/release-markdown.js';

const SECTION_ORDER_INDEX = new Map(
  SECTION_ORDER.map((sectionName, index) => [sectionName.toLowerCase(), index]),
);

function moveDependencyUpdatesToChore(markdown: string): string {
  if (!markdown) return markdown;
  const document = splitMarkdownSections(markdown);
  const { sections } = document;
  if (!sections.length) return markdown;

  const changedIndex = sections.findIndex(
    (section) => section.name.toLowerCase() === SECTION_CHANGED.toLowerCase(),
  );
  if (changedIndex === -1) return markdown;

  const changedSection = sections[changedIndex];
  const movedBullets: string[] = [];
  const retainedLines: string[] = [];

  const outsideFence = markLinesOutsideFencedCode(changedSection.lines);
  for (const [index, line] of changedSection.lines.entries()) {
    if (!outsideFence[index] || !BULLET_PREFIX_RE.test(line)) {
      retainedLines.push(line);
      continue;
    }
    const title = line.replace(BULLET_PREFIX_RE, '').trim();
    if (isDependencyUpdateTitle(title)) {
      movedBullets.push(line);
    } else {
      retainedLines.push(line);
    }
  }

  if (!movedBullets.length) return markdown;
  changedSection.lines = retainedLines;

  if (!hasMeaningfulMarkdownContent(changedSection.lines)) {
    sections.splice(changedIndex, 1);
  }

  let choreSection = sections.find(
    (section) => section.name.toLowerCase() === SECTION_CHORE.toLowerCase(),
  );
  if (!choreSection) {
    const choreOrder =
      SECTION_ORDER_INDEX.get(SECTION_CHORE.toLowerCase()) ??
      Number.POSITIVE_INFINITY;
    let insertIndex = sections.length;
    for (let i = 0; i < sections.length; i += 1) {
      const currentOrder =
        SECTION_ORDER_INDEX.get(sections[i].name.toLowerCase()) ??
        Number.POSITIVE_INFINITY;
      if (currentOrder > choreOrder) {
        insertIndex = i;
        break;
      }
    }
    choreSection = {
      headingLine: `### ${SECTION_CHORE}`,
      name: SECTION_CHORE,
      lines: [],
    };
    sections.splice(insertIndex, 0, choreSection);
  }

  appendUniqueBulletLines(choreSection, movedBullets);
  return renderMarkdownSections(document);
}

function moveBreakingChangesToTop(markdown: string): string {
  if (!markdown) return markdown;
  const document = splitMarkdownSections(markdown);
  const { sections } = document;
  if (!sections.length) return markdown;

  const isBreakingWithContent = (section: MarkdownSectionBlock) =>
    section.name.toLowerCase() === SECTION_BREAKING_CHANGES.toLowerCase() &&
    hasMeaningfulMarkdownContent(section.lines);

  const breakingSections = sections.filter(isBreakingWithContent);
  if (!breakingSections.length) return markdown;

  const mergeBreakingLines = (blocks: MarkdownSectionBlock[]): string[] => {
    const merged: string[] = [];
    for (const block of blocks) {
      if (merged.length) {
        const last = merged[merged.length - 1];
        const nextFirst = block.lines[0];
        if (last?.trim() && nextFirst?.trim()) {
          merged.push('');
        }
      }
      merged.push(...block.lines);
    }
    return merged;
  };

  let breakingAfterNonBreaking = false;
  let foundNonBreaking = false;
  for (const section of sections) {
    if (isBreakingWithContent(section)) {
      if (foundNonBreaking) {
        breakingAfterNonBreaking = true;
        break;
      }
    } else {
      foundNonBreaking = true;
    }
  }

  const hasMultipleBreaking = breakingSections.length > 1;
  if (
    !breakingAfterNonBreaking &&
    !hasMultipleBreaking &&
    isBreakingWithContent(sections[0])
  )
    return markdown;

  const mergedBreakingSection: MarkdownSectionBlock = {
    headingLine: breakingSections[0].headingLine,
    name: SECTION_BREAKING_CHANGES,
    lines: mergeBreakingLines(breakingSections),
  };
  document.sections = [
    mergedBreakingSection,
    ...sections.filter((section) => !isBreakingWithContent(section)),
  ];
  return renderMarkdownSections(document);
}

// WHY: Matches an outer link whose label is itself a link, e.g.
// `[[label](innerUrl)](outerUrl)`. The destinations are captured separately so
// that ambiguous pairs can be reported instead of silently rewritten.
const NESTED_LINK_RE =
  /(?<![\\!])\[\[([^[\]\r\n]+)\]\(([^()\s]+)\)\]\(([^()\s]+)\)/g;

// WHY: Inline code spans are matched per line so a literal example such as
// `[[label](url)](url)` in backticks is treated as code, not as a link to fix.
// The closing run must equal the opening run, so ``a`b`` is one span.
const INLINE_CODE_SPAN_RE = /(`+)(?!`)[\s\S]*?(?<!`)\1(?!`)/g;

function collapseNestedLinksInText(text: string): string {
  return text.replace(
    NESTED_LINK_RE,
    (match, label: string, innerUrl: string, outerUrl: string) => {
      if (innerUrl === outerUrl) return `[${label}](${innerUrl})`;
      console.warn(`Warning: malformed nested link left unchanged: ${match}`);
      return match;
    },
  );
}

/**
 * Apply nested-link collapsing to a single line, skipping inline code spans.
 * @param line One line of markdown outside fenced code.
 * @returns Line with nested links collapsed outside inline code.
 */
function collapseNestedLinksOutsideInlineCode(line: string): string {
  let result = '';
  let cursor = 0;
  for (const codeSpan of line.matchAll(INLINE_CODE_SPAN_RE)) {
    const spanStart = codeSpan.index ?? 0;
    result += collapseNestedLinksInText(line.slice(cursor, spanStart));
    result += codeSpan[0];
    cursor = spanStart + codeSpan[0].length;
  }
  return result + collapseNestedLinksInText(line.slice(cursor));
}

/**
 * Collapse `[[label](url)](url)` into `[label](url)` outside fenced and inline
 * code, and warn about nested links whose destinations differ.
 * WHY: Generated text can repeat a link as the label of an outer link to the
 * same URL, which renders as a stray `[` and a dangling `](url)`. A pair with
 * different destinations has no unambiguous fix, so it is left untouched and
 * reported for a human to resolve before publishing.
 * @param markdown Section markdown to normalize.
 * @returns Markdown with duplicate link wrappers collapsed.
 */
function collapseDuplicateLinkWrappers(markdown: string): string {
  const lines = markdown.split('\n');
  const outsideFence = markLinesOutsideFencedCode(lines);
  return lines
    .map((line, index) => {
      if (!outsideFence[index]) return line;
      return collapseNestedLinksOutsideInlineCode(line);
    })
    .join('\n');
}

/**
 * Apply standard post-processing to a generated changelog section.
 * - Collapses duplicated link wrappers such as `[[label](url)](url)`.
 * - Removes redundant merged PR bullet lines that duplicate individual entries.
 * - Attaches PR numbers to bullet titles when a mapping is known.
 * @param markdown Section markdown produced by the LLM or fallback.
 * @param titleToPr Lookup from normalized bullet titles to PR numbers.
 * @returns Cleaned and enriched section markdown.
 */
export function postprocessSection(
  markdown: string,
  titleToPr: Record<string, number>,
  repo?: { owner: string; repo: string },
): string {
  // WHY: Keep the section concise and link-rich for reviewers.
  let processedMarkdown = collapseDuplicateLinkWrappers(markdown);
  processedMarkdown = removeMergedPRs(processedMarkdown);
  processedMarkdown = attachPrNumbers(processedMarkdown, titleToPr, repo);
  processedMarkdown = moveDependencyUpdatesToChore(processedMarkdown);
  processedMarkdown = moveBreakingChangesToTop(processedMarkdown);
  return processedMarkdown;
}
