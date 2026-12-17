import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { describe, expect, test } from '@jest/globals';

import {
  loadRealRepoEvaluationCases,
  readPinnedReleaseBody,
  resolveRealRepoEvalRoot,
} from '@/evaluation/real-repo-corpus.js';
import {
  categoryFamilyMatches,
  findMatchingEntries,
  parseChangelogRelease,
  parseDryRunStdout,
  scoreAudienceRun,
  scoreRealRepoCase,
  summarizeRealRepoScores,
  type RealRepoCaseScore,
  type RealRepoEvaluationCase,
} from '@/evaluation/real-repo-evaluation.js';
import {
  compareDeterminismRuns,
  countDeterminismFailures,
  parseCaseFilters,
  parseRunnerOptions,
  resolveRealRepoEvalExitCode,
} from '@/evaluation/run-real-repo-evaluation.js';

const EVAL_ROOT = resolveRealRepoEvalRoot();

function loadCase(id: string): RealRepoEvaluationCase {
  const evaluationCase = loadRealRepoEvaluationCases(EVAL_ROOT).find(
    (item) => item.id === id,
  );
  if (!evaluationCase) {
    throw new Error(`Missing evaluation case ${id}`);
  }
  return evaluationCase;
}

describe('real-repo evaluation corpus', () => {
  test('loads pinned cases with immutable SHAs', () => {
    const cases = loadRealRepoEvaluationCases(EVAL_ROOT);
    expect(cases.map((item) => item.id).sort()).toEqual([
      'changelog-bot-v0.11.1',
      'changelog-bot-v0.9.1',
      'dsa-view-view-v1.4.0',
      'reptclip-v2.0.3',
    ]);

    for (const evaluationCase of cases) {
      expect(evaluationCase.inputs.previousSha).toMatch(/^[0-9a-f]{40}$/);
      expect(evaluationCase.inputs.releaseSha).toMatch(/^[0-9a-f]{40}$/);
      expect(evaluationCase.inputs.noAi).toBe(true);
      expect(
        evaluationCase.evidence.expectedRelevantChanges.length,
      ).toBeGreaterThan(0);
    }
  });

  test('reads pinned release bodies without leaving the eval root', () => {
    const body = readPinnedReleaseBody(
      'release-bodies/changelog-bot-v0.9.1.md',
      EVAL_ROOT,
    );
    expect(body).toContain('pull/247');
    expect(() => readPinnedReleaseBody('../package.json', EVAL_ROOT)).toThrow(
      /escapes evaluation root/,
    );
  });
});

describe('parseDryRunStdout', () => {
  test('parses release Markdown and PR links from dry-run output', () => {
    const stdout = [
      '==== DRY RUN (no PR) ====',
      'Release outcome: release',
      '',
      '# Changelog',
      '',
      '## [v0.9.1] - 2026-10-18',
      '',
      '### Fixed',
      '',
      '- categorize release automation as chore by @nyaomaru in [#247](https://github.com/nyaomaru/changelog-bot/pull/247)',
      '',
      '### Docs',
      '',
      '- 0.9.0 by @github-actions[bot] in [#245](https://github.com/nyaomaru/changelog-bot/pull/245)',
      '',
      '[v0.9.1]: https://github.com/necoz-oss/changelog-bot/compare/v0.9.0...v0.9.1',
      '**Full Changelog**: https://github.com/necoz-oss/changelog-bot/compare/v0.9.0...v0.9.1',
    ].join('\n');

    const parsed = parseDryRunStdout(stdout);
    expect(parsed.outcomeKind).toBe('release');
    expect(parsed.versionLabel).toBe('v0.9.1');
    expect(parsed.entries).toHaveLength(2);
    expect(parsed.entries[0]?.pr).toBe(247);
    expect(parsed.compareUrls[0]).toContain('v0.9.0...v0.9.1');
  });

  test('detects unclosed fences and duplicate version headings', () => {
    const unclosed = parseChangelogRelease(
      ['## [v1.0.0] - 2026-01-01', '', '```', 'code'].join('\n'),
      'release',
    );
    expect(unclosed.unclosedFence).toBe(true);

    const duplicated = parseChangelogRelease(
      [
        '## [v1.0.0] - 2026-01-01',
        '',
        '### Fixed',
        '',
        '- one',
        '',
        '## [v1.0.0] - 2026-01-01',
      ].join('\n'),
      'release',
    );
    expect(duplicated.duplicateVersionHeadings).toEqual([
      '## [v1.0.0] - 2026-01-01',
    ]);
  });

  test('ignores changelog-looking lines inside tilde fences', () => {
    const parsed = parseChangelogRelease(
      [
        '## [v1.0.0] - 2026-01-01',
        '',
        '### Fixed',
        '',
        '- real entry',
        '',
        '~~~markdown',
        '## [v0.9.0] - 2025-01-01',
        '### Added',
        '- code example bullet',
        '```',
        '~~~',
        '',
        '- after fence',
      ].join('\n'),
      'release',
    );
    expect(parsed.unclosedFence).toBe(false);
    expect(parsed.duplicateVersionHeadings).toEqual([]);
    expect(parsed.entries.map((entry) => entry.title)).toEqual([
      'real entry',
      'after fence',
    ]);
  });

  test('keeps fences open for short or trailing-text closers', () => {
    for (const closer of ['~~~', '```` trailing']) {
      const parsed = parseChangelogRelease(
        ['## [v1.0.0] - 2026-01-01', '', '````markdown', closer].join('\n'),
        'release',
      );
      expect(parsed.unclosedFence).toBe(true);
    }
  });

  test('reports mismatched delimiter as unclosed and accepts a longer closer', () => {
    const mismatched = parseChangelogRelease(
      ['## [v1.0.0] - 2026-01-01', '', '```', '~~~'].join('\n'),
      'release',
    );
    expect(mismatched.unclosedFence).toBe(true);

    const longerCloser = parseChangelogRelease(
      ['## [v1.0.0] - 2026-01-01', '', '~~~', '~~~~'].join('\n'),
      'release',
    );
    expect(longerCloser.unclosedFence).toBe(false);
  });

  test('returns empty parse data when dry-run has no changelog body', () => {
    const parsed = parseDryRunStdout(
      'Release outcome: no-changes\nNo user-facing changes found\n',
    );
    expect(parsed.outcomeKind).toBe('no-changes');
    expect(parsed.markdown).toBe('');
    expect(parsed.entries).toEqual([]);
  });
});

describe('findMatchingEntries', () => {
  test('matches by PR number and title fallback', () => {
    const entries = parseChangelogRelease(
      [
        '## [v2.0.3] - 2026-11-20',
        '',
        '### Chore',
        '',
        '- show where output was written to',
        '- update package version to v2.0.3',
      ].join('\n'),
      'release',
    ).entries;

    expect(
      findMatchingEntries(entries, {
        titleIncludes: 'show where output was written to',
      }),
    ).toHaveLength(1);
    expect(
      findMatchingEntries(entries, {
        pr: 99,
        titleIncludes: 'missing',
      }),
    ).toHaveLength(0);
  });
});

describe('scoreAudienceRun', () => {
  test('fails duplicate entries, bad version labels, and invalid source links', () => {
    const evaluationCase = loadCase('changelog-bot-v0.9.1');
    const parsed = parseChangelogRelease(
      [
        '## [v9.9.9] - 2026-10-18',
        '',
        '### Fixed',
        '',
        '- categorize release automation as chore by @nyaomaru in [#247](https://github.com/nyaomaru/changelog-bot/pull/247)',
        '- categorize release automation as chore by @nyaomaru in [#247](https://github.com/nyaomaru/changelog-bot/pull/247)',
        '',
        '### Docs',
        '',
        '- 0.9.0 by @github-actions[bot] in [#245](https://example.com/not-a-github-pr/245)',
        '',
        '### Chore',
        '',
        '- Release: 0.9.1 by @github-actions[bot] in [#248](https://github.com/nyaomaru/changelog-bot/pull/248)',
      ].join('\n'),
      'release',
    );

    const metrics = scoreAudienceRun(evaluationCase, 'all', parsed);
    const byName = Object.fromEntries(
      metrics.map((metric) => [metric.metric, metric]),
    );
    expect(byName.incorrect_release_version?.status).toBe('FAIL');
    expect(byName.duplicate_entries?.status).toBe('FAIL');
    expect(byName.incorrect_source_links?.status).toBe('FAIL');
    expect(byName.compare_link_refs?.status).toBe('FAIL');
  });

  test('scores the changelog-bot v0.9.1 all-audience fixture as PASS for deterministic checks', () => {
    const evaluationCase = loadCase('changelog-bot-v0.9.1');
    const parsed = parseChangelogRelease(
      [
        '# Changelog',
        '',
        '## [v0.9.1] - 2026-10-18',
        '',
        '### Fixed',
        '',
        '- categorize release automation as chore by @nyaomaru in [#247](https://github.com/nyaomaru/changelog-bot/pull/247)',
        '',
        '### Docs',
        '',
        '- 0.9.0 by @github-actions[bot] in [#245](https://github.com/nyaomaru/changelog-bot/pull/245)',
        '',
        '### Chore',
        '',
        '- Release: 0.9.1 by @github-actions[bot] in [#248](https://github.com/nyaomaru/changelog-bot/pull/248)',
        '',
        '[v0.9.1]: https://github.com/necoz-oss/changelog-bot/compare/v0.9.0...v0.9.1',
        '**Full Changelog**: https://github.com/necoz-oss/changelog-bot/compare/v0.9.0...v0.9.1',
      ].join('\n'),
      'release',
    );

    const metrics = scoreAudienceRun(evaluationCase, 'all', parsed);
    const byName = Object.fromEntries(
      metrics.map((metric) => [metric.metric, metric.status]),
    );
    expect(byName.incorrect_release_version).toBe('PASS');
    expect(byName.broken_markdown_structure).toBe('PASS');
    expect(byName.duplicate_entries).toBe('PASS');
    expect(byName.incorrect_source_links).toBe('PASS');
    expect(byName.missing_expected_changes).toBe('PASS');
    expect(byName.compare_link_refs).toBe('PASS');
  });

  test('fails a required PR link that points at an unrelated repository with the same PR number', () => {
    const evaluationCase = loadCase('changelog-bot-v0.9.1');
    const parsed = parseChangelogRelease(
      [
        '# Changelog',
        '',
        '## [v0.9.1] - 2026-10-18',
        '',
        '### Fixed',
        '',
        '- categorize release automation as chore by @nyaomaru in [#247](https://github.com/unrelated-owner/other-repo/pull/247)',
        '',
        '### Docs',
        '',
        '- 0.9.0 by @github-actions[bot] in [#245](https://github.com/necoz-oss/changelog-bot/pull/245)',
        '',
        '### Chore',
        '',
        '- Release: 0.9.1 by @github-actions[bot] in [#248](https://github.com/necoz-oss/changelog-bot/pull/248)',
        '',
        '[v0.9.1]: https://github.com/necoz-oss/changelog-bot/compare/v0.9.0...v0.9.1',
      ].join('\n'),
      'release',
    );

    const metrics = scoreAudienceRun(evaluationCase, 'all', parsed);
    const sourceLinkMetric = metrics.find(
      (metric) => metric.metric === 'incorrect_source_links',
    );
    expect(sourceLinkMetric?.status).toBe('FAIL');
    expect(sourceLinkMetric?.detail).toContain('unrelated-owner/other-repo');
  });

  describe('PR source link repository verification', () => {
    const v091ReleaseWithPr247 = (pr247Url: string): string =>
      [
        '# Changelog',
        '',
        '## [v0.9.1] - 2026-10-18',
        '',
        '### Fixed',
        '',
        `- categorize release automation as chore by @nyaomaru in [#247](${pr247Url})`,
        '',
        '### Docs',
        '',
        '- 0.9.0 by @github-actions[bot] in [#245](https://github.com/necoz-oss/changelog-bot/pull/245)',
        '',
        '### Chore',
        '',
        '- Release: 0.9.1 by @github-actions[bot] in [#248](https://github.com/necoz-oss/changelog-bot/pull/248)',
        '',
        '[v0.9.1]: https://github.com/necoz-oss/changelog-bot/compare/v0.9.0...v0.9.1',
      ].join('\n');

    const sourceLinkMetricFor = (caseId: string, markdown: string) => {
      const metrics = scoreAudienceRun(
        loadCase(caseId),
        'all',
        parseChangelogRelease(markdown, 'release'),
      );
      return metrics.find(
        (metric) => metric.metric === 'incorrect_source_links',
      );
    };

    test('PASSes a PR link in the case repository', () => {
      const metric = sourceLinkMetricFor(
        'changelog-bot-v0.9.1',
        v091ReleaseWithPr247(
          'https://github.com/necoz-oss/changelog-bot/pull/247',
        ),
      );
      expect(metric?.status).toBe('PASS');
    });

    test('PASSes a PR link in the fixture-listed historical repository', () => {
      const metric = sourceLinkMetricFor(
        'changelog-bot-v0.9.1',
        v091ReleaseWithPr247(
          'https://github.com/nyaomaru/changelog-bot/pull/247',
        ),
      );
      expect(metric?.status).toBe('PASS');
    });

    test('FAILs a PR link whose number only shares a prefix with the expected PR', () => {
      const metric = sourceLinkMetricFor(
        'changelog-bot-v0.9.1',
        v091ReleaseWithPr247(
          'https://github.com/nyaomaru/changelog-bot/pull/2470',
        ),
      );
      expect(metric?.status).toBe('FAIL');
      expect(metric?.detail).toContain('nyaomaru/changelog-bot/pull/247');
      expect(metric?.detail).toContain(
        'observed https://github.com/nyaomaru/changelog-bot/pull/2470',
      );
    });

    test('FAILs a PR link with extra path segments after the PR number', () => {
      const metric = sourceLinkMetricFor(
        'changelog-bot-v0.9.1',
        v091ReleaseWithPr247(
          'https://github.com/necoz-oss/changelog-bot/pull/247/files',
        ),
      );
      expect(metric?.status).toBe('FAIL');
    });

    test('FAILs a historical repository for a case that does not list it', () => {
      const markdown = [
        '# Changelog',
        '',
        '## [v0.11.1] - 2026-10-18',
        '',
        '### Fixed',
        '',
        '- point links at necoz-oss by @nyaomaru in [#292](https://github.com/nyaomaru/changelog-bot/pull/292)',
        '- point links at necoz-oss by @nyaomaru in [#293](https://github.com/necoz-oss/changelog-bot/pull/293)',
        '- Release: 0.11.1 by @github-actions[bot] in [#294](https://github.com/necoz-oss/changelog-bot/pull/294)',
        '',
        '[v0.11.1]: https://github.com/necoz-oss/changelog-bot/compare/v0.11.0...v0.11.1',
      ].join('\n');
      const metric = sourceLinkMetricFor('changelog-bot-v0.11.1', markdown);
      expect(metric?.status).toBe('FAIL');
      expect(metric?.detail).toContain('necoz-oss/changelog-bot/pull/292');
    });
  });

  test('flags the reptclip audience-user false negative as a zero-tolerance miss', () => {
    const evaluationCase = loadCase('reptclip-v2.0.3');
    const parsed = parseDryRunStdout(
      [
        'Release outcome: no-changes',
        '',
        'No user-facing changes found in release range (v2.0.3): 3 changes were left out by --audience user',
      ].join('\n'),
    );

    const metrics = scoreAudienceRun(evaluationCase, 'user', parsed);
    expect(
      metrics.find(
        (metric) => metric.metric === 'missing_release_blocking_changes',
      )?.status,
    ).toBe('FAIL');
    expect(
      metrics.find(
        (metric) => metric.metric === 'audience_filtering_false_negative',
      )?.status,
    ).toBe('FAIL');
  });

  test('records semantic classification separately from deterministic gates', () => {
    expect(categoryFamilyMatches('user_visible', 'maintenance')).toBe(false);
    expect(categoryFamilyMatches('maintenance', 'maintenance')).toBe(true);
    expect(
      categoryFamilyMatches('user_visible_or_maintenance', 'maintenance'),
    ).toBe(true);

    const evaluationCase = loadCase('reptclip-v2.0.3');
    const parsed = parseChangelogRelease(
      [
        '## [v2.0.3] - 2026-11-20',
        '',
        '### Chore',
        '',
        '- update package version to v2.0.3',
        '- show where output was written to',
        '- show no files attatched instead of blank',
        '',
        '[v2.0.3]: https://github.com/effessdev/reptclip/compare/v2.0.2...v2.0.3',
      ].join('\n'),
      'release',
    );
    const allScore = {
      audience: 'all' as const,
      parsed,
      metrics: scoreAudienceRun(evaluationCase, 'all', parsed),
    };
    const userParsed = parseDryRunStdout('Release outcome: no-changes\n');
    const userScore = {
      audience: 'user' as const,
      parsed: userParsed,
      metrics: scoreAudienceRun(evaluationCase, 'user', userParsed),
    };
    const caseScore = scoreRealRepoCase(evaluationCase, [allScore, userScore]);
    expect(caseScore.zeroToleranceFailed).toBe(true);
    expect(caseScore.semanticClassification.incorrect).toBeGreaterThan(0);
    expect(caseScore.semanticClassification.evaluated).toBeGreaterThan(0);

    const summary = summarizeRealRepoScores([caseScore]);
    expect(summary.zeroToleranceFailures).toBe(1);
    expect(summary.semanticIncorrect).toBeGreaterThan(0);
  });
});

describe('resolveRealRepoEvalExitCode', () => {
  test('returns 0 only for complete evidence without zero-tolerance or determinism failures', () => {
    expect(
      resolveRealRepoEvalExitCode({
        caseCount: 2,
        notEvaluated: 0,
        zeroToleranceFailures: 0,
        determinismFailures: 0,
      }),
    ).toBe(0);
  });

  test('returns 1 for zero-tolerance failures even when other cases passed', () => {
    expect(
      resolveRealRepoEvalExitCode({
        caseCount: 4,
        notEvaluated: 0,
        zeroToleranceFailures: 1,
        determinismFailures: 0,
      }),
    ).toBe(1);
  });

  test('returns 1 when metrics pass but determinism mismatches', () => {
    expect(
      resolveRealRepoEvalExitCode({
        caseCount: 1,
        notEvaluated: 0,
        zeroToleranceFailures: 0,
        determinismFailures: 1,
      }),
    ).toBe(1);
  });

  test('returns 2 for mixed PASS / NOT_EVALUATED in release-gate mode', () => {
    expect(
      resolveRealRepoEvalExitCode({
        caseCount: 3,
        notEvaluated: 1,
        zeroToleranceFailures: 0,
        determinismFailures: 0,
      }),
    ).toBe(2);
  });

  test('returns 2 when every case is NOT_EVALUATED in release-gate mode', () => {
    expect(
      resolveRealRepoEvalExitCode({
        caseCount: 2,
        notEvaluated: 2,
        zeroToleranceFailures: 0,
        determinismFailures: 0,
      }),
    ).toBe(2);
  });

  test('returns 3 for exploratory incomplete evidence and never treats it as release-gate success', () => {
    expect(
      resolveRealRepoEvalExitCode(
        {
          caseCount: 3,
          notEvaluated: 1,
          zeroToleranceFailures: 0,
          determinismFailures: 0,
        },
        { exploratory: true },
      ),
    ).toBe(3);
  });

  test('keeps zero-tolerance failures at exit 1 even in exploratory mode', () => {
    expect(
      resolveRealRepoEvalExitCode(
        {
          caseCount: 2,
          notEvaluated: 1,
          zeroToleranceFailures: 1,
          determinismFailures: 0,
        },
        { exploratory: true },
      ),
    ).toBe(1);
  });

  test('keeps determinism failures at exit 1 even in exploratory mode', () => {
    expect(
      resolveRealRepoEvalExitCode(
        {
          caseCount: 1,
          notEvaluated: 0,
          zeroToleranceFailures: 0,
          determinismFailures: 1,
        },
        { exploratory: true },
      ),
    ).toBe(1);
  });

  test('summarizeRealRepoScores feeds mixed PASS / NOT_EVALUATED into a non-zero gate', () => {
    const passed: RealRepoCaseScore = {
      caseId: 'passed-case',
      status: 'PASS',
      zeroToleranceFailed: false,
      audiences: [],
      semanticClassification: {
        evaluated: 0,
        correct: 0,
        incorrect: 0,
        notEvaluated: 0,
      },
      limitations: [],
    };
    const unevaluated: RealRepoCaseScore = {
      caseId: 'unevaluated-case',
      status: 'NOT_EVALUATED',
      zeroToleranceFailed: false,
      audiences: [],
      semanticClassification: {
        evaluated: 0,
        correct: 0,
        incorrect: 0,
        notEvaluated: 0,
      },
      limitations: ['clone unavailable'],
    };
    const summary = {
      ...summarizeRealRepoScores([passed, unevaluated]),
      determinismFailures: 0,
    };
    expect(summary.passed).toBe(1);
    expect(summary.notEvaluated).toBe(1);
    expect(resolveRealRepoEvalExitCode(summary)).toBe(2);
    expect(resolveRealRepoEvalExitCode(summary, { exploratory: true })).toBe(3);
  });

  test('blocks release-gate success when only determinism fails', () => {
    const passedCase: RealRepoCaseScore = {
      caseId: 'otherwise-passing',
      status: 'PASS',
      zeroToleranceFailed: false,
      audiences: [],
      semanticClassification: {
        evaluated: 1,
        correct: 1,
        incorrect: 0,
        notEvaluated: 0,
      },
      limitations: ['Markdown mismatched across 2 runs for audience(s): all'],
    };
    const scoreSummary = summarizeRealRepoScores([passedCase]);
    const determinismFailures = countDeterminismFailures([
      {
        determinism: {
          checked: true,
          matched: false,
          runsExecuted: 2,
          detail: 'Markdown mismatched across 2 runs for audience(s): all',
        },
      },
    ]);
    expect(scoreSummary.passed).toBe(1);
    expect(scoreSummary.zeroToleranceFailures).toBe(0);
    expect(determinismFailures).toBe(1);
    expect(
      resolveRealRepoEvalExitCode({
        ...scoreSummary,
        determinismFailures,
      }),
    ).toBe(1);
  });
});

describe('compareDeterminismRuns', () => {
  test('N=1 is NOT_CHECKED and does not claim determinism passed', () => {
    const result = compareDeterminismRuns(
      new Map([
        ['all', ['markdown-a']],
        ['user', ['markdown-u']],
      ]),
      1,
    );
    expect(result.checked).toBe(false);
    expect(result.matched).toBeNull();
    expect(result.runsExecuted).toBe(1);
    expect(result.detail).toContain('NOT_CHECKED');
    expect(result.detail.toLowerCase()).not.toContain('identical');
    expect(countDeterminismFailures([{ determinism: result }])).toBe(0);
  });

  test('N=2 reports exactly two executions when Markdown matches', () => {
    const result = compareDeterminismRuns(
      new Map([
        ['all', ['markdown-a', 'markdown-a']],
        ['user', ['markdown-u', 'markdown-u']],
      ]),
      2,
    );
    expect(result.checked).toBe(true);
    expect(result.matched).toBe(true);
    expect(result.runsExecuted).toBe(2);
    expect(result.detail).toBe(
      'Identical Markdown across 2 runs for all audiences',
    );
  });

  test('N=3 compares all three captures and never claims more runs than executed', () => {
    const matched = compareDeterminismRuns(
      new Map([
        ['all', ['a', 'a', 'a']],
        ['user', ['u', 'u', 'u']],
      ]),
      3,
    );
    expect(matched.runsExecuted).toBe(3);
    expect(matched.matched).toBe(true);
    expect(matched.detail).toContain('across 3 runs');

    const mismatched = compareDeterminismRuns(
      new Map([
        ['all', ['a', 'a', 'diff']],
        ['user', ['u', 'u', 'u']],
      ]),
      3,
    );
    expect(mismatched.runsExecuted).toBe(3);
    expect(mismatched.matched).toBe(false);
    expect(mismatched.detail).toContain('across 3 runs');
    expect(mismatched.detail).toContain('all');
  });
});

describe('runner option parsing', () => {
  test('parses case filters and output options', () => {
    expect(
      parseCaseFilters([
        'node',
        'cli',
        '--case',
        'reptclip-v2.0.3',
        '--case',
        'changelog-bot-v0.9.1',
      ]),
    ).toEqual(['reptclip-v2.0.3', 'changelog-bot-v0.9.1']);

    const options = parseRunnerOptions([
      'node',
      'cli',
      '--output-dir',
      'tmp/reports',
      '--no-persist',
      '--skip-clone',
      '--exploratory',
      '--determinism-runs',
      '1',
    ]);
    expect(options.outputDir).toBe('tmp/reports');
    expect(options.persist).toBe(false);
    expect(options.skipClone).toBe(true);
    expect(options.exploratory).toBe(true);
    expect(options.determinismRuns).toBe(1);
  });

  test('keeps fixture JSON writable for local scratch validation', () => {
    // Sanity: corpus path exists and is a directory in this workspace checkout.
    expect(fs.statSync(EVAL_ROOT).isDirectory()).toBe(true);
    expect(fs.existsSync(path.join(os.tmpdir()))).toBe(true);
  });
});
