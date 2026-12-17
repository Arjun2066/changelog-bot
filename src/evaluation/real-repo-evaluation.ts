import {
  SECTION_ADDED,
  SECTION_BREAKING_CHANGES,
  SECTION_CHANGED,
  SECTION_CHORE,
  SECTION_DOCS,
  SECTION_FIXED,
  SECTION_REVERTED,
  SECTION_TEST,
} from '@/constants/changelog.js';

/** Evaluation verdict for one measured check. */
export type MetricStatus = 'PASS' | 'FAIL' | 'NOT_EVALUATED';

/** How heavily a missing/misclassified change weighs for release gating. */
export type ChangeImpact = 'release-blocking' | 'non-blocking';

/** Coarse category family used for semantic scoring. */
export type CategoryFamily =
  'user_visible' | 'maintenance' | 'user_visible_or_maintenance';

/** Matchers used to locate an expected change in generated Markdown. */
export type ChangeMatch = {
  /** Pull request number when the change is PR-backed. */
  pr?: number;
  /** Case-insensitive substring expected in the rendered title/bullet. */
  titleIncludes?: string;
  /** Full or prefix commit SHA when the change is commit-backed. */
  commitShaPrefix?: string;
};

/** Evidence-backed expected change recorded in a fixture. */
export type ExpectedRelevantChange = {
  /** Stable fixture-local identifier. */
  id: string;
  /** How to find the change in generated output. */
  match: ChangeMatch;
  /** Source evidence inspected when labeling the expectation. */
  sourceEvidence: string;
  /** Whether the change should remain for `--audience user`. */
  userVisible: boolean;
  /** Expected coarse classification family. */
  expectedCategoryFamily: CategoryFamily;
  /** Gate severity when the change is missing. */
  impact: ChangeImpact;
  /** Optional reviewer notes. */
  notes?: string;
};

/** Required PR source link expectation. */
export type RequiredSourceLink = {
  /** Pull request number that must appear as a Markdown link. */
  pr: number;
  /** Audiences that must include the link. */
  audiences: Array<'all' | 'user'>;
};

/** Audience-specific inclusion/exclusion expectations. */
export type AudienceExpectation = {
  /** Fixture change IDs that must appear. */
  mustInclude?: string[];
  /** Fixture change IDs that must not appear. */
  mustExclude?: string[];
  /** Whether an empty user-audience release is acceptable. */
  allowNoChanges?: boolean;
  /** Optional reviewer notes. */
  notes?: string;
};

/** Semantic classification expectation for one change. */
export type ClassificationExpectation = {
  /** Fixture change ID. */
  changeId: string;
  /** Audience whose rendered output is inspected. */
  audience: 'all' | 'user';
  /** Expected coarse family. */
  expectedFamily: CategoryFamily;
  /** Always semantic; kept explicit for report clarity. */
  severity: 'semantic';
};

/** Markdown structural expectations. */
export type MarkdownExpectation = {
  /** Require a version H2 heading. */
  requireReleaseHeading?: boolean;
  /** Fail when more than one version H2 appears. */
  forbidDuplicateVersionHeadings?: boolean;
  /** Fail when fenced code blocks are left unclosed. */
  requireClosedFences?: boolean;
};

/** Executable inputs for one real-repository evaluation case. */
export type RealRepoEvaluationInputs = {
  /** Previous release boundary ref (tag or SHA). */
  previousRef: string;
  /** Immutable SHA for previousRef. */
  previousSha: string;
  /** Release tag or ref passed to the CLI. */
  releaseTag: string;
  /** Immutable SHA for the release tip. */
  releaseSha: string;
  /** `--release-name` value. */
  releaseName: string;
  /** Optional pinned release-body file relative to evaluations/real-repo. */
  releaseBodyFile?: string;
  /** Always true for this baseline; kept for explicitness. */
  noAi: true;
};

/** One reproducible real-repository evaluation case. */
export type RealRepoEvaluationCase = {
  /** Stable case identifier. */
  id: string;
  /** Short human description. */
  description: string;
  /** owner/repo under evaluation. */
  repository: string;
  /** Whether the workspace clone can be reused or an external clone is required. */
  repoAccess: 'local-workspace' | 'clone-required';
  /** Clone URL when repoAccess is clone-required. */
  cloneUrl?: string;
  /** Related GitHub issues. */
  relatedIssues?: number[];
  /** Pinned CLI/git inputs. */
  inputs: RealRepoEvaluationInputs;
  /** Evidence used to define expectations. */
  evidence: {
    summary: string;
    expectedRelevantChanges: ExpectedRelevantChange[];
    limitations?: string[];
  };
  /** Machine-checked expectations. */
  expectations: {
    versionLabel: string;
    requiredSourceLinks: RequiredSourceLink[];
    audience: {
      all: AudienceExpectation;
      user: AudienceExpectation;
    };
    classification: ClassificationExpectation[];
    markdown: MarkdownExpectation;
    compareLinkRepo: string;
    /**
     * Former owner/repo identifiers whose PR links are still accepted for this case.
     * Only list explicit historical relocations; other repositories fail.
     */
    historicalSourceRepositories?: string[];
    compareLinkPreviousRef: string;
    compareLinkReleaseRef: string;
    /** When false, missing-change scoring only covers the curated subset. */
    exhaustiveMissingChanges?: boolean;
  };
  /** Declared zero-tolerance metrics for this case. */
  gate: {
    zeroToleranceMetrics: string[];
  };
};

/** One rendered changelog bullet with its section heading. */
export type ParsedChangelogEntry = {
  /** Section heading text (e.g. Fixed). */
  section: string;
  /** Bullet title text before authorship/link suffixes. */
  title: string;
  /** Pull request number when present. */
  pr?: number;
  /** Pull request URL when present. */
  url?: string;
  /** Original bullet line. */
  raw: string;
};

/** Parsed release Markdown extracted from dry-run output. */
export type ParsedChangelogRelease = {
  /** Raw Markdown body for the release (may be empty on no-changes). */
  markdown: string;
  /** Outcome inferred from dry-run diagnostics. */
  outcomeKind: 'release' | 'no-changes' | 'unknown';
  /** First version heading line, when present. */
  versionHeading: string | null;
  /** Version label inside the heading (e.g. v0.9.1). */
  versionLabel: string | null;
  /** Parsed bullet entries. */
  entries: ParsedChangelogEntry[];
  /** Compare / Full Changelog URLs found in the body. */
  compareUrls: string[];
  /** True when a fenced code block is left open. */
  unclosedFence: boolean;
  /** Duplicate version heading texts. */
  duplicateVersionHeadings: string[];
};

/** Result of one metric check. */
export type MetricResult = {
  /** Metric identifier. */
  metric: string;
  /** PASS / FAIL / NOT_EVALUATED. */
  status: MetricStatus;
  /** Whether this metric is part of the zero-tolerance gate. */
  zeroTolerance: boolean;
  /** Whether this metric is semantic (non-gating by default). */
  semantic: boolean;
  /** Human-readable detail. */
  detail: string;
};

/** Scored audience run for one case. */
export type AudienceRunScore = {
  /** Audience used for the run. */
  audience: 'all' | 'user';
  /** Parsed generated release. */
  parsed: ParsedChangelogRelease;
  /** Metric results for this audience. */
  metrics: MetricResult[];
};

/** Full score for one evaluation case. */
export type RealRepoCaseScore = {
  /** Case identifier. */
  caseId: string;
  /** Overall case status after combining metrics. */
  status: MetricStatus;
  /** Whether any zero-tolerance metric failed. */
  zeroToleranceFailed: boolean;
  /** Per-audience scores. */
  audiences: AudienceRunScore[];
  /** Semantic classification tallies across evaluated expectations. */
  semanticClassification: {
    evaluated: number;
    correct: number;
    incorrect: number;
    notEvaluated: number;
  };
  /** Free-form limitations observed while scoring. */
  limitations: string[];
};

const USER_VISIBLE_SECTIONS = new Set<string>([
  SECTION_BREAKING_CHANGES,
  SECTION_ADDED,
  SECTION_FIXED,
  SECTION_CHANGED,
]);

const MAINTENANCE_SECTIONS = new Set<string>([
  SECTION_DOCS,
  SECTION_TEST,
  SECTION_CHORE,
  SECTION_REVERTED,
]);

const VERSION_HEADING_RE =
  /^##\s+\[([^\]]+)\](?:\s+-\s+(\d{4}-\d{2}-\d{2}))?\s*$/;
const SECTION_HEADING_RE = /^###\s+(.+?)\s*$/;
/**
 * Fence delimiter line: a run of 3+ backticks or tildes, then optional info string.
 * WHY: CommonMark lets tildes open fences and only a matching character and an
 * at-least-as-long run close one, so headings inside examples are not release content.
 */
const FENCE_DELIMITER_RE = /^(`{3,}|~{3,})(.*)$/;

/** Opening fence state tracked while scanning Markdown lines. */
type OpenFence = {
  /** Delimiter character: '`' or '~'. */
  character: string;
  /** Length of the opening delimiter run. */
  length: number;
};

/**
 * Check whether a fence delimiter line closes the currently open fence.
 * @param fenceMatch Match of FENCE_DELIMITER_RE on the candidate line.
 * @param openFence Fence opened earlier in the document.
 * @returns True when the character matches, the run is long enough, and no info string follows.
 */
function closesFence(
  fenceMatch: RegExpExecArray,
  openFence: OpenFence,
): boolean {
  const delimiterRun = fenceMatch[1] ?? '';
  const trailingText = fenceMatch[2] ?? '';
  return (
    trailingText.trim() === '' &&
    delimiterRun.charAt(0) === openFence.character &&
    delimiterRun.length >= openFence.length
  );
}
const BULLET_RE =
  /^- (.+?)(?: by @[^\s]+)?(?: in \[#(\d+)\]\((https?:\/\/[^)]+)\))?\s*$/;
const COMPARE_URL_RE =
  /https:\/\/github\.com\/[^/\s]+\/[^/\s]+\/compare\/[^\s)]+/g;
const PR_LINK_RE =
  /\[#(\d+)\]\((https:\/\/github\.com\/[^/\s]+\/[^/\s]+\/pull\/\d+)\)/g;

/**
 * Repositories whose PR links count as valid for a case: the case's own repository
 * plus any explicitly pinned historical relocations.
 * WHY: Old release notes legitimately link to a former owner. Only fixture-listed
 * repositories are accepted so arbitrary repositories never pass.
 * @param evaluationCase Case whose expectations define the accepted repositories.
 * @returns Lowercased `owner/repo` identifiers.
 */
function acceptedSourceRepositories(
  evaluationCase: RealRepoEvaluationCase,
): string[] {
  const historical =
    evaluationCase.expectations.historicalSourceRepositories ?? [];
  return [evaluationCase.repository, ...historical].map((repo) =>
    repo.toLowerCase(),
  );
}

/**
 * Whether a PR URL points at the expected PR number in an accepted repository.
 * WHY: Exact path matching rejects the substring false positives of `/pull/247`
 * matching `/pull/2470`, and extra path segments such as `/pull/247/files`.
 * GitHub owner/repo names are case-insensitive, so comparison is lowercased.
 * @param prUrl Full PR URL captured from the Markdown link.
 * @param prNumber Expected PR number.
 * @param acceptedRepositories Lowercased `owner/repo` identifiers.
 * @returns True when the URL is `https://github.com/<accepted>/pull/<prNumber>`.
 */
function isAcceptedPrSourceUrl(
  prUrl: string,
  prNumber: number,
  acceptedRepositories: string[],
): boolean {
  const urlMatch =
    /^https:\/\/github\.com\/([^/\s]+\/[^/\s]+)\/pull\/(\d+)$/.exec(prUrl);
  if (!urlMatch) return false;
  const repository = (urlMatch[1] ?? '').toLowerCase();
  const urlPrNumber = Number(urlMatch[2]);
  return urlPrNumber === prNumber && acceptedRepositories.includes(repository);
}

/**
 * Map a rendered section heading to a coarse category family.
 * @param section Section heading from generated Markdown.
 * @returns Family label, or null when the section is unrecognized.
 */
export function categoryFamilyForSection(
  section: string,
): Exclude<CategoryFamily, 'user_visible_or_maintenance'> | null {
  if (USER_VISIBLE_SECTIONS.has(section)) return 'user_visible';
  if (MAINTENANCE_SECTIONS.has(section)) return 'maintenance';
  return null;
}

/**
 * Whether an observed section family satisfies an expected family.
 * @param expected Expected family from the fixture.
 * @param observed Observed family from generated Markdown.
 * @returns True when the observation matches the expectation.
 */
export function categoryFamilyMatches(
  expected: CategoryFamily,
  observed: Exclude<CategoryFamily, 'user_visible_or_maintenance'> | null,
): boolean {
  if (!observed) return false;
  if (expected === 'user_visible_or_maintenance') return true;
  return expected === observed;
}

/**
 * Extract the generated changelog Markdown from CLI dry-run stdout.
 * @param stdout Full CLI stdout.
 * @returns Markdown body beginning at the changelog heading, or empty string.
 */
export function extractChangelogMarkdown(stdout: string): string {
  const lines = stdout.split(/\r?\n/);
  const startIndex = lines.findIndex(
    (line) => line === '# Changelog' || VERSION_HEADING_RE.test(line),
  );
  if (startIndex === -1) return '';
  return lines.slice(startIndex).join('\n').trimEnd();
}

/**
 * Infer the release outcome kind from dry-run diagnostics text.
 * @param stdout Full CLI stdout.
 * @returns Outcome kind when the diagnostic line is present.
 */
export function extractOutcomeKind(
  stdout: string,
): ParsedChangelogRelease['outcomeKind'] {
  const match = /Release outcome:\s*(release|no-changes)/.exec(stdout);
  if (!match) return 'unknown';
  return match[1] as 'release' | 'no-changes';
}

/**
 * Parse generated release Markdown into structured entries.
 * @param markdown Changelog Markdown body.
 * @param outcomeKind Outcome reported by dry-run diagnostics.
 * @returns Parsed release representation used by scorers.
 */
export function parseChangelogRelease(
  markdown: string,
  outcomeKind: ParsedChangelogRelease['outcomeKind'] = 'unknown',
): ParsedChangelogRelease {
  const lines = markdown.split(/\r?\n/);
  const versionHeadings: string[] = [];
  const entries: ParsedChangelogEntry[] = [];
  let currentSection = '';
  let openFence: OpenFence | null = null;

  for (const line of lines) {
    const trimmed = line.trimEnd();
    const fenceMatch = FENCE_DELIMITER_RE.exec(trimmed);
    if (openFence) {
      if (fenceMatch && closesFence(fenceMatch, openFence)) openFence = null;
      continue;
    }
    if (fenceMatch) {
      const delimiterRun = fenceMatch[1] ?? '';
      openFence = {
        character: delimiterRun.charAt(0),
        length: delimiterRun.length,
      };
      continue;
    }

    const versionMatch = VERSION_HEADING_RE.exec(trimmed);
    if (versionMatch) {
      versionHeadings.push(trimmed);
      continue;
    }

    const sectionMatch = SECTION_HEADING_RE.exec(trimmed);
    if (sectionMatch) {
      currentSection = sectionMatch[1] ?? '';
      continue;
    }

    const bulletMatch = BULLET_RE.exec(trimmed);
    if (bulletMatch && currentSection) {
      const title = (bulletMatch[1] ?? '').trim();
      const prText = bulletMatch[2];
      const url = bulletMatch[3];
      entries.push({
        section: currentSection,
        title,
        ...(prText ? { pr: Number(prText) } : {}),
        ...(url ? { url } : {}),
        raw: trimmed,
      });
    }
  }

  const compareUrls = [...markdown.matchAll(COMPARE_URL_RE)].map(
    (match) => match[0] ?? '',
  );
  const duplicateVersionHeadings = [
    ...new Set(
      versionHeadings.filter(
        (heading, index) => versionHeadings.indexOf(heading) !== index,
      ),
    ),
  ];

  const firstHeading = versionHeadings[0] ?? null;
  const versionLabel = firstHeading
    ? (VERSION_HEADING_RE.exec(firstHeading)?.[1] ?? null)
    : null;

  return {
    markdown,
    outcomeKind,
    versionHeading: firstHeading,
    versionLabel,
    entries,
    compareUrls,
    unclosedFence: openFence !== null,
    duplicateVersionHeadings,
  };
}

/**
 * Parse dry-run stdout into a structured release representation.
 * @param stdout Full CLI stdout.
 * @returns Parsed release plus inferred outcome.
 */
export function parseDryRunStdout(stdout: string): ParsedChangelogRelease {
  const outcomeKind = extractOutcomeKind(stdout);
  const markdown = extractChangelogMarkdown(stdout);
  return parseChangelogRelease(markdown, outcomeKind);
}

/**
 * Find generated entries that match a fixture change matcher.
 * @param entries Parsed changelog entries.
 * @param match Fixture matcher.
 * @returns Matching entries.
 */
export function findMatchingEntries(
  entries: readonly ParsedChangelogEntry[],
  match: ChangeMatch,
): ParsedChangelogEntry[] {
  return entries.filter((entry) => {
    const haystack = `${entry.title} ${entry.raw}`.toLowerCase();
    const titleNeedle = match.titleIncludes?.toLowerCase();

    if (match.pr !== undefined) {
      if (entry.pr === match.pr) return true;
      // WHY: Rate-limited metadata lookups can omit PR numbers from bullets.
      // Fall back to the reviewed title needle when the PR field is absent.
      return (
        entry.pr === undefined &&
        Boolean(titleNeedle && haystack.includes(titleNeedle))
      );
    }

    if (titleNeedle && haystack.includes(titleNeedle)) return true;

    if (match.commitShaPrefix) {
      const prefix = match.commitShaPrefix.toLowerCase();
      return haystack.includes(prefix) || haystack.includes(prefix.slice(0, 7));
    }

    return false;
  });
}

function metric(
  name: string,
  status: MetricStatus,
  detail: string,
  options?: { zeroTolerance?: boolean; semantic?: boolean },
): MetricResult {
  return {
    metric: name,
    status,
    zeroTolerance: options?.zeroTolerance ?? false,
    semantic: options?.semantic ?? false,
    detail,
  };
}

/**
 * Score one audience run against a fixture case.
 * @param evaluationCase Fixture definition.
 * @param audience Audience used for generation.
 * @param parsed Parsed dry-run output.
 * @returns Metric results for the audience run.
 */
export function scoreAudienceRun(
  evaluationCase: RealRepoEvaluationCase,
  audience: 'all' | 'user',
  parsed: ParsedChangelogRelease,
): MetricResult[] {
  const results: MetricResult[] = [];
  const changesById = new Map(
    evaluationCase.evidence.expectedRelevantChanges.map((change) => [
      change.id,
      change,
    ]),
  );
  const audienceExpectation = evaluationCase.expectations.audience[audience];
  const markdownExpectation = evaluationCase.expectations.markdown;

  // Version rendering
  if (!evaluationCase.expectations.versionLabel) {
    results.push(
      metric(
        'incorrect_release_version',
        'NOT_EVALUATED',
        'No versionLabel expectation',
      ),
    );
  } else if (parsed.outcomeKind === 'no-changes' && audience === 'user') {
    results.push(
      metric(
        'incorrect_release_version',
        audienceExpectation.allowNoChanges ? 'PASS' : 'NOT_EVALUATED',
        audienceExpectation.allowNoChanges
          ? 'no-changes outcome accepted for user audience'
          : 'no-changes outcome; version heading not rendered',
        { zeroTolerance: true },
      ),
    );
  } else if (!parsed.versionLabel) {
    results.push(
      metric(
        'incorrect_release_version',
        'FAIL',
        'Missing version heading in generated Markdown',
        { zeroTolerance: true },
      ),
    );
  } else if (parsed.versionLabel !== evaluationCase.expectations.versionLabel) {
    results.push(
      metric(
        'incorrect_release_version',
        'FAIL',
        `Expected ${evaluationCase.expectations.versionLabel}, got ${parsed.versionLabel}`,
        { zeroTolerance: true },
      ),
    );
  } else {
    results.push(
      metric(
        'incorrect_release_version',
        'PASS',
        `Version heading renders ${parsed.versionLabel}`,
        { zeroTolerance: true },
      ),
    );
  }

  // Markdown structure
  if (markdownExpectation.requireClosedFences && parsed.unclosedFence) {
    results.push(
      metric(
        'broken_markdown_structure',
        'FAIL',
        'Unclosed fenced code block',
        { zeroTolerance: true },
      ),
    );
  } else if (
    markdownExpectation.forbidDuplicateVersionHeadings &&
    parsed.duplicateVersionHeadings.length > 0
  ) {
    results.push(
      metric(
        'broken_markdown_structure',
        'FAIL',
        `Duplicate version headings: ${parsed.duplicateVersionHeadings.join(', ')}`,
        { zeroTolerance: true },
      ),
    );
  } else if (
    markdownExpectation.requireReleaseHeading &&
    parsed.outcomeKind !== 'no-changes' &&
    !parsed.versionHeading
  ) {
    results.push(
      metric(
        'broken_markdown_structure',
        'FAIL',
        'Missing release version heading',
        { zeroTolerance: true },
      ),
    );
  } else {
    results.push(
      metric(
        'broken_markdown_structure',
        'PASS',
        'No structural Markdown failures detected',
        { zeroTolerance: true },
      ),
    );
  }

  // Duplicate entries (same PR or identical title+section)
  const duplicateKeys = new Map<string, number>();
  for (const entry of parsed.entries) {
    const key =
      entry.pr !== undefined
        ? `pr:${entry.pr}`
        : `title:${entry.section}:${entry.title.toLowerCase()}`;
    duplicateKeys.set(key, (duplicateKeys.get(key) ?? 0) + 1);
  }
  const duplicates = [...duplicateKeys.entries()].filter(
    ([, count]) => count > 1,
  );
  results.push(
    duplicates.length
      ? metric(
          'duplicate_entries',
          'FAIL',
          `Duplicate entries: ${duplicates.map(([key]) => key).join(', ')}`,
          { zeroTolerance: true },
        )
      : metric('duplicate_entries', 'PASS', 'No duplicate entries detected', {
          zeroTolerance: true,
        }),
  );

  // Missing expected changes / audience filtering
  const mustInclude = audienceExpectation.mustInclude ?? [];
  const mustExclude = audienceExpectation.mustExclude ?? [];
  const missing: string[] = [];
  const missingBlocking: string[] = [];
  for (const changeId of mustInclude) {
    const expected = changesById.get(changeId);
    if (!expected) {
      missing.push(`${changeId} (undefined in fixture)`);
      continue;
    }
    const matches = findMatchingEntries(parsed.entries, expected.match);
    if (!matches.length) {
      missing.push(changeId);
      if (expected.impact === 'release-blocking')
        missingBlocking.push(changeId);
    }
  }

  if (parsed.outcomeKind === 'no-changes' && mustInclude.length > 0) {
    results.push(
      metric(
        'audience_filtering_false_negative',
        audience === 'user' ? 'FAIL' : 'NOT_EVALUATED',
        `no-changes outcome while mustInclude=${mustInclude.join(', ')}`,
      ),
    );
  } else if (missing.length === 0) {
    results.push(
      metric(
        'missing_expected_changes',
        'PASS',
        `All mustInclude changes present (${mustInclude.length || 0})`,
      ),
    );
    if (audience === 'user') {
      results.push(
        metric(
          'audience_filtering_false_negative',
          'PASS',
          'Required user-visible changes survived audience filtering',
        ),
      );
    }
  } else {
    results.push(
      metric(
        'missing_expected_changes',
        'FAIL',
        `Missing changes: ${missing.join(', ')}`,
      ),
    );
    if (audience === 'user') {
      results.push(
        metric(
          'audience_filtering_false_negative',
          'FAIL',
          `User audience omitted required changes: ${missing.join(', ')}`,
        ),
      );
    }
  }

  results.push(
    missingBlocking.length
      ? metric(
          'missing_release_blocking_changes',
          'FAIL',
          `Missing release-blocking changes: ${missingBlocking.join(', ')}`,
          { zeroTolerance: true },
        )
      : metric(
          'missing_release_blocking_changes',
          'PASS',
          'No release-blocking curated changes missing',
          { zeroTolerance: true },
        ),
  );

  const unexpectedlyPresent: string[] = [];
  for (const changeId of mustExclude) {
    const expected = changesById.get(changeId);
    if (!expected) continue;
    if (findMatchingEntries(parsed.entries, expected.match).length) {
      unexpectedlyPresent.push(changeId);
    }
  }
  results.push(
    unexpectedlyPresent.length
      ? metric(
          'audience_filtering_false_positive',
          'FAIL',
          `mustExclude changes still present: ${unexpectedlyPresent.join(', ')}`,
        )
      : metric(
          'audience_filtering_false_positive',
          'PASS',
          'No mustExclude changes present',
        ),
  );

  // Source links
  const requiredLinks = evaluationCase.expectations.requiredSourceLinks.filter(
    (link) => link.audiences.includes(audience),
  );
  if (!requiredLinks.length) {
    results.push(
      metric(
        'incorrect_source_links',
        'NOT_EVALUATED',
        'No required source links for this audience',
        { zeroTolerance: true },
      ),
    );
  } else if (parsed.outcomeKind === 'no-changes') {
    results.push(
      metric(
        'incorrect_source_links',
        'FAIL',
        'no-changes outcome omitted required source links',
        { zeroTolerance: true },
      ),
    );
  } else {
    const linkFailures: string[] = [];
    const acceptedRepositories = acceptedSourceRepositories(evaluationCase);
    for (const required of requiredLinks) {
      const prLinks = [...parsed.markdown.matchAll(PR_LINK_RE)].filter(
        (match) => Number(match[1]) === required.pr,
      );
      if (!prLinks.length) {
        linkFailures.push(`missing PR #${required.pr}`);
        continue;
      }
      const valid = prLinks.some((match) =>
        isAcceptedPrSourceUrl(
          match[2] ?? '',
          required.pr,
          acceptedRepositories,
        ),
      );
      if (!valid) {
        const observedUrls = prLinks.map((match) => match[2] ?? '').join(', ');
        linkFailures.push(
          `invalid URL for PR #${required.pr}: expected one of ` +
            `${acceptedRepositories.map((repo) => `${repo}/pull/${required.pr}`).join(', ')}; ` +
            `observed ${observedUrls}`,
        );
      }
    }
    results.push(
      linkFailures.length
        ? metric('incorrect_source_links', 'FAIL', linkFailures.join('; '), {
            zeroTolerance: true,
          })
        : metric(
            'incorrect_source_links',
            'PASS',
            `Required PR links present for audience=${audience}`,
            { zeroTolerance: true },
          ),
    );
  }

  // Compare link refs (deterministic correctness when a release body exists)
  if (parsed.compareUrls.length === 0) {
    results.push(
      metric(
        'compare_link_refs',
        parsed.outcomeKind === 'no-changes' ? 'NOT_EVALUATED' : 'FAIL',
        'No compare URLs found',
      ),
    );
  } else {
    const expectedRepo = evaluationCase.expectations.compareLinkRepo;
    const expectedPrevious = evaluationCase.expectations.compareLinkPreviousRef;
    const expectedRelease = evaluationCase.expectations.compareLinkReleaseRef;
    const ok = parsed.compareUrls.some(
      (url) =>
        url.includes(`github.com/${expectedRepo}/compare/`) &&
        url.includes(`${expectedPrevious}...${expectedRelease}`),
    );
    results.push(
      ok
        ? metric(
            'compare_link_refs',
            'PASS',
            `Compare link uses ${expectedRepo} ${expectedPrevious}...${expectedRelease}`,
          )
        : metric(
            'compare_link_refs',
            'FAIL',
            `Compare URLs did not match expected refs: ${parsed.compareUrls.join(', ')}`,
          ),
    );
  }

  // Semantic classification
  for (const expectation of evaluationCase.expectations.classification) {
    if (expectation.audience !== audience) continue;
    const expectedChange = changesById.get(expectation.changeId);
    if (!expectedChange) {
      results.push(
        metric(
          'incorrect_user_visible_classification',
          'NOT_EVALUATED',
          `Unknown changeId ${expectation.changeId}`,
          { semantic: true },
        ),
      );
      continue;
    }
    const matches = findMatchingEntries(parsed.entries, expectedChange.match);
    if (!matches.length) {
      results.push(
        metric(
          'incorrect_user_visible_classification',
          'NOT_EVALUATED',
          `${expectation.changeId} not present for classification check`,
          { semantic: true },
        ),
      );
      continue;
    }
    const observed = categoryFamilyForSection(matches[0]?.section ?? '');
    const correct = categoryFamilyMatches(expectation.expectedFamily, observed);
    results.push(
      metric(
        'incorrect_user_visible_classification',
        correct ? 'PASS' : 'FAIL',
        correct
          ? `${expectation.changeId} section=${matches[0]?.section} matches ${expectation.expectedFamily}`
          : `${expectation.changeId} section=${matches[0]?.section ?? 'unknown'} does not match ${expectation.expectedFamily}`,
        { semantic: true },
      ),
    );
  }

  return results;
}

/**
 * Combine audience scores into a case-level scorecard.
 * @param evaluationCase Fixture definition.
 * @param audienceScores Per-audience metric results and parses.
 * @returns Aggregated case score.
 */
export function scoreRealRepoCase(
  evaluationCase: RealRepoEvaluationCase,
  audienceScores: AudienceRunScore[],
): RealRepoCaseScore {
  const allMetrics = audienceScores.flatMap((score) => score.metrics);
  const zeroToleranceFailed = allMetrics.some(
    (result) => result.zeroTolerance && result.status === 'FAIL',
  );
  const hasFail = allMetrics.some((result) => result.status === 'FAIL');
  const hasPass = allMetrics.some((result) => result.status === 'PASS');

  let status: MetricStatus = 'NOT_EVALUATED';
  if (zeroToleranceFailed || hasFail) status = 'FAIL';
  else if (hasPass) status = 'PASS';

  const semanticMetrics = allMetrics.filter(
    (result) =>
      result.semantic &&
      result.metric === 'incorrect_user_visible_classification',
  );
  const semanticClassification = {
    evaluated: semanticMetrics.filter(
      (result) => result.status !== 'NOT_EVALUATED',
    ).length,
    correct: semanticMetrics.filter((result) => result.status === 'PASS')
      .length,
    incorrect: semanticMetrics.filter((result) => result.status === 'FAIL')
      .length,
    notEvaluated: semanticMetrics.filter(
      (result) => result.status === 'NOT_EVALUATED',
    ).length,
  };

  return {
    caseId: evaluationCase.id,
    status,
    zeroToleranceFailed,
    audiences: audienceScores,
    semanticClassification,
    limitations: evaluationCase.evidence.limitations ?? [],
  };
}

/**
 * Summarize case scores into baseline totals.
 * @param scores Case scores.
 * @returns Aggregate counters for reporting.
 */
export function summarizeRealRepoScores(scores: readonly RealRepoCaseScore[]): {
  caseCount: number;
  passed: number;
  failed: number;
  notEvaluated: number;
  zeroToleranceFailures: number;
  semanticCorrect: number;
  semanticIncorrect: number;
  semanticEvaluated: number;
} {
  return {
    caseCount: scores.length,
    passed: scores.filter((score) => score.status === 'PASS').length,
    failed: scores.filter((score) => score.status === 'FAIL').length,
    notEvaluated: scores.filter((score) => score.status === 'NOT_EVALUATED')
      .length,
    zeroToleranceFailures: scores.filter((score) => score.zeroToleranceFailed)
      .length,
    semanticCorrect: scores.reduce(
      (total, score) => total + score.semanticClassification.correct,
      0,
    ),
    semanticIncorrect: scores.reduce(
      (total, score) => total + score.semanticClassification.incorrect,
      0,
    ),
    semanticEvaluated: scores.reduce(
      (total, score) => total + score.semanticClassification.evaluated,
      0,
    ),
  };
}
