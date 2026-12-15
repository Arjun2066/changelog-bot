import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import {
  loadRealRepoEvaluationCases,
  readPinnedReleaseBody,
  resolveRealRepoEvalRoot,
} from '@/evaluation/real-repo-corpus.js';
import {
  parseDryRunStdout,
  scoreAudienceRun,
  scoreRealRepoCase,
  summarizeRealRepoScores,
  type AudienceRunScore,
  type RealRepoCaseScore,
  type RealRepoEvaluationCase,
} from '@/evaluation/real-repo-evaluation.js';

const DEFAULT_OUTPUT_DIRECTORY = path.join('evaluations', 'reports');
const DEFAULT_CACHE_DIRECTORY = path.join('evaluations', 'real-repo', '.cache');
const AUDIENCES = ['all', 'user'] as const;

type RunnerOptions = {
  caseIds?: string[];
  outputDir: string;
  persist: boolean;
  skipClone: boolean;
  determinismRuns: number;
  evalRoot: string;
  cliEntry: string;
  workspaceRoot: string;
};

type CaseExecutionResult = {
  score: RealRepoCaseScore;
  limitations: string[];
  commands: string[];
  determinism: {
    checked: boolean;
    matched: boolean | null;
    detail: string;
  };
};

/**
 * Parse `--case` filters from argv.
 * @param argv Process arguments.
 * @returns Case id filters when provided.
 */
export function parseCaseFilters(argv: string[] = process.argv): string[] {
  const filters: string[] = [];
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--case' && argv[index + 1]) {
      filters.push(argv[index + 1] ?? '');
      index += 1;
    }
  }
  return filters.filter(Boolean);
}

/**
 * Parse runner CLI options from argv/env.
 * @param argv Process arguments.
 * @returns Normalized runner options.
 */
export function parseRunnerOptions(
  argv: string[] = process.argv,
): RunnerOptions {
  const outputFlagIndex = argv.indexOf('--output-dir');
  const outputDir =
    outputFlagIndex !== -1 && argv[outputFlagIndex + 1]
      ? (argv[outputFlagIndex + 1] as string)
      : process.env.REAL_REPO_EVAL_OUTPUT_DIR || DEFAULT_OUTPUT_DIRECTORY;

  const determinismFlagIndex = argv.indexOf('--determinism-runs');
  const determinismRuns = Number(
    determinismFlagIndex !== -1 && argv[determinismFlagIndex + 1]
      ? argv[determinismFlagIndex + 1]
      : process.env.REAL_REPO_EVAL_DETERMINISM_RUNS || '2',
  );

  const workspaceRoot = process.cwd();
  const cliEntry = path.join(workspaceRoot, 'dist', 'cli.js');

  return {
    caseIds: parseCaseFilters(argv),
    outputDir,
    persist: !(
      argv.includes('--no-persist') ||
      process.env.REAL_REPO_EVAL_NO_PERSIST === 'true' ||
      process.env.REAL_REPO_EVAL_NO_PERSIST === '1'
    ),
    skipClone:
      argv.includes('--skip-clone') ||
      process.env.REAL_REPO_EVAL_SKIP_CLONE === 'true' ||
      process.env.REAL_REPO_EVAL_SKIP_CLONE === '1',
    determinismRuns:
      Number.isFinite(determinismRuns) && determinismRuns > 0
        ? Math.floor(determinismRuns)
        : 2,
    evalRoot: resolveRealRepoEvalRoot(),
    cliEntry,
    workspaceRoot,
  };
}

function runGit(args: string[], cwd: string): string {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

/**
 * Ensure a repository path contains the pinned refs/SHAs for a case.
 * @param repoPath Local repository path.
 * @param evaluationCase Case under evaluation.
 * @returns Verification detail string.
 */
export function assertPinnedRefs(
  repoPath: string,
  evaluationCase: RealRepoEvaluationCase,
): string {
  const previousSha = runGit(
    ['rev-parse', `${evaluationCase.inputs.previousRef}^{commit}`],
    repoPath,
  );
  const releaseSha = runGit(
    ['rev-parse', `${evaluationCase.inputs.releaseTag}^{commit}`],
    repoPath,
  );
  if (previousSha !== evaluationCase.inputs.previousSha) {
    throw new Error(
      `${evaluationCase.id}: ${evaluationCase.inputs.previousRef} resolved to ${previousSha}, expected ${evaluationCase.inputs.previousSha}`,
    );
  }
  if (releaseSha !== evaluationCase.inputs.releaseSha) {
    throw new Error(
      `${evaluationCase.id}: ${evaluationCase.inputs.releaseTag} resolved to ${releaseSha}, expected ${evaluationCase.inputs.releaseSha}`,
    );
  }
  return `pinned refs ok (${evaluationCase.inputs.previousRef}=${previousSha.slice(0, 7)}, ${evaluationCase.inputs.releaseTag}=${releaseSha.slice(0, 7)})`;
}

/**
 * Resolve or clone the repository needed by a case.
 * @param evaluationCase Case under evaluation.
 * @param options Runner options.
 * @returns Local repo path and any access limitations.
 */
export function resolveCaseRepository(
  evaluationCase: RealRepoEvaluationCase,
  options: RunnerOptions,
): { repoPath: string; limitations: string[] } {
  const limitations: string[] = [];

  if (evaluationCase.repoAccess === 'local-workspace') {
    return { repoPath: options.workspaceRoot, limitations };
  }

  if (options.skipClone) {
    throw new Error(
      `${evaluationCase.id}: clone required but --skip-clone was set`,
    );
  }

  if (!evaluationCase.cloneUrl) {
    throw new Error(
      `${evaluationCase.id}: cloneUrl is required for clone-required cases`,
    );
  }

  const cacheRoot = path.resolve(
    options.workspaceRoot,
    DEFAULT_CACHE_DIRECTORY,
  );
  fs.mkdirSync(cacheRoot, { recursive: true });
  const repoPath = path.join(
    cacheRoot,
    evaluationCase.repository.replace('/', '__'),
  );

  if (!fs.existsSync(path.join(repoPath, '.git'))) {
    execFileSync(
      'git',
      [
        'clone',
        '--filter=blob:none',
        '--no-checkout',
        evaluationCase.cloneUrl,
        repoPath,
      ],
      { stdio: 'inherit' },
    );
  }

  try {
    // WHY: Fetch both pinned commits (not only tags) so previous-tag detection and
    // compare-link generation can walk real ancestry instead of a one-commit shallow tip.
    execFileSync(
      'git',
      [
        'fetch',
        '--tags',
        'origin',
        evaluationCase.inputs.previousSha,
        evaluationCase.inputs.releaseSha,
        evaluationCase.inputs.previousRef,
        evaluationCase.inputs.releaseTag,
      ],
      { cwd: repoPath, stdio: 'inherit' },
    );
  } catch (error) {
    limitations.push(
      `Pinned commit/tag fetch for ${evaluationCase.repository} reported an error; attempting local refs. ${String(error)}`,
    );
  }

  // WHY: Blobless clones may still lack parents between tags; deepen until
  // merge-base works so compare links do not fall back to firstCommit.
  try {
    runGit(
      [
        'merge-base',
        evaluationCase.inputs.previousSha,
        evaluationCase.inputs.releaseSha,
      ],
      repoPath,
    );
  } catch {
    try {
      execFileSync('git', ['fetch', '--deepen=200', 'origin'], {
        cwd: repoPath,
        stdio: 'inherit',
      });
      limitations.push(
        `Deepened ${evaluationCase.repository} history so merge-base(${evaluationCase.inputs.previousRef}, ${evaluationCase.inputs.releaseTag}) is available`,
      );
    } catch (deepenError) {
      limitations.push(
        `Deepen fetch failed for ${evaluationCase.repository}: ${String(deepenError)}`,
      );
    }
  }

  try {
    execFileSync(
      'git',
      ['checkout', '--detach', evaluationCase.inputs.releaseSha],
      { cwd: repoPath, stdio: 'inherit' },
    );
  } catch (error) {
    throw new Error(
      `${evaluationCase.id}: failed to checkout pinned release SHA ${evaluationCase.inputs.releaseSha}`,
      { cause: error },
    );
  }

  return { repoPath, limitations };
}

function buildCliArgs(params: {
  evaluationCase: RealRepoEvaluationCase;
  repoPath: string;
  audience: 'all' | 'user';
  changelogPath: string;
  releaseBody?: string;
}): string[] {
  const cliArgs = [
    '--repo-path',
    params.repoPath,
    '--changelog-path',
    params.changelogPath,
    '--release-tag',
    params.evaluationCase.inputs.releaseTag,
    '--release-name',
    params.evaluationCase.inputs.releaseName,
    '--no-ai',
    '--audience',
    params.audience,
    '--dry-run',
  ];
  if (params.releaseBody !== undefined) {
    cliArgs.push('--release-body', params.releaseBody);
  }
  return cliArgs;
}

/**
 * Run one dry-run audience invocation and return stdout.
 * @param params CLI invocation inputs.
 * @returns Captured stdout text.
 */
export function runChangelogDryRun(params: {
  options: RunnerOptions;
  evaluationCase: RealRepoEvaluationCase;
  repoPath: string;
  audience: 'all' | 'user';
  releaseBody?: string;
}): { stdout: string; command: string } {
  const tempDirectory = fs.mkdtempSync(
    path.join(os.tmpdir(), 'real-repo-eval-'),
  );
  const changelogPath = path.join(tempDirectory, 'CHANGELOG.md');
  fs.writeFileSync(changelogPath, '# Changelog\n\n', 'utf8');

  const cliArgs = buildCliArgs({
    evaluationCase: params.evaluationCase,
    repoPath: params.repoPath,
    audience: params.audience,
    changelogPath,
    releaseBody: params.releaseBody,
  });

  const env = {
    ...process.env,
    REPO_FULL_NAME: params.evaluationCase.repository,
  };

  const command = `REPO_FULL_NAME=${params.evaluationCase.repository} node ${params.options.cliEntry} ${cliArgs
    .map((part) => JSON.stringify(part))
    .join(' ')}`;

  try {
    const stdout = execFileSync(
      process.execPath,
      [params.options.cliEntry, ...cliArgs],
      {
        cwd: params.options.workspaceRoot,
        encoding: 'utf8',
        env,
        maxBuffer: 10 * 1024 * 1024,
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );
    return { stdout, command };
  } finally {
    fs.rmSync(tempDirectory, { recursive: true, force: true });
  }
}

/**
 * Execute and score one evaluation case.
 * @param evaluationCase Case fixture.
 * @param options Runner options.
 * @returns Case execution result.
 */
export function executeRealRepoCase(
  evaluationCase: RealRepoEvaluationCase,
  options: RunnerOptions,
): CaseExecutionResult {
  const limitations: string[] = [];
  const commands: string[] = [];
  const { repoPath, limitations: repoLimitations } = resolveCaseRepository(
    evaluationCase,
    options,
  );
  limitations.push(...repoLimitations);

  try {
    limitations.push(assertPinnedRefs(repoPath, evaluationCase));
  } catch (error) {
    const failedScore = scoreRealRepoCase(evaluationCase, []);
    return {
      score: {
        ...failedScore,
        status: 'NOT_EVALUATED',
        limitations: [
          ...limitations,
          `Pinned ref verification failed: ${error instanceof Error ? error.message : String(error)}`,
        ],
      },
      limitations: [
        ...limitations,
        `Pinned ref verification failed: ${error instanceof Error ? error.message : String(error)}`,
      ],
      commands,
      determinism: {
        checked: false,
        matched: null,
        detail: 'NOT_EVALUATED because pinned refs could not be verified',
      },
    };
  }

  const releaseBody = evaluationCase.inputs.releaseBodyFile
    ? readPinnedReleaseBody(
        evaluationCase.inputs.releaseBodyFile,
        options.evalRoot,
      )
    : undefined;

  const audienceScores: AudienceRunScore[] = [];
  const firstMarkdownByAudience = new Map<'all' | 'user', string>();

  for (const audience of AUDIENCES) {
    const { stdout, command } = runChangelogDryRun({
      options,
      evaluationCase,
      repoPath,
      audience,
      releaseBody,
    });
    commands.push(command);
    const parsed = parseDryRunStdout(stdout);
    firstMarkdownByAudience.set(audience, parsed.markdown);
    audienceScores.push({
      audience,
      parsed,
      metrics: scoreAudienceRun(evaluationCase, audience, parsed),
    });
  }

  const determinism = {
    checked: false,
    matched: null as boolean | null,
    detail: 'Determinism check not requested',
  };

  if (options.determinismRuns >= 2) {
    determinism.checked = true;
    const mismatches: string[] = [];
    for (const audience of AUDIENCES) {
      const { stdout } = runChangelogDryRun({
        options,
        evaluationCase,
        repoPath,
        audience,
        releaseBody,
      });
      const second = parseDryRunStdout(stdout).markdown;
      const first = firstMarkdownByAudience.get(audience) ?? '';
      if (first !== second) {
        mismatches.push(audience);
      }
    }
    determinism.matched = mismatches.length === 0;
    determinism.detail = determinism.matched
      ? `Identical Markdown across ${options.determinismRuns} runs for all audiences`
      : `Markdown mismatched on re-run for audience(s): ${mismatches.join(', ')}`;
    if (!determinism.matched) {
      limitations.push(determinism.detail);
    }
  }

  const score = scoreRealRepoCase(evaluationCase, audienceScores);
  return {
    score: {
      ...score,
      limitations: [...score.limitations, ...limitations],
    },
    limitations,
    commands,
    determinism,
  };
}

function formatReportMarkdown(params: {
  results: CaseExecutionResult[];
  summary: ReturnType<typeof summarizeRealRepoScores>;
  options: RunnerOptions;
  startedAt: string;
}): string {
  const lines: string[] = [
    '# Real-repository changelog evaluation report',
    '',
    `- Started: ${params.startedAt}`,
    `- Workspace: ${params.options.workspaceRoot}`,
    `- CLI: ${params.options.cliEntry}`,
    `- Determinism runs: ${params.options.determinismRuns}`,
    '',
    '## Summary',
    '',
    `- Cases: ${params.summary.caseCount}`,
    `- PASS: ${params.summary.passed}`,
    `- FAIL: ${params.summary.failed}`,
    `- NOT_EVALUATED: ${params.summary.notEvaluated}`,
    `- Zero-tolerance failures: ${params.summary.zeroToleranceFailures}`,
    `- Semantic classification correct/evaluated: ${params.summary.semanticCorrect}/${params.summary.semanticEvaluated}`,
    `- Semantic classification incorrect: ${params.summary.semanticIncorrect}`,
    '',
    '## Cases',
    '',
  ];

  for (const result of params.results) {
    lines.push(`### ${result.score.caseId}: ${result.score.status}`);
    lines.push('');
    lines.push(
      `- Zero-tolerance failed: ${result.score.zeroToleranceFailed ? 'yes' : 'no'}`,
    );
    lines.push(`- Determinism: ${result.determinism.detail}`);
    if (result.score.limitations.length) {
      lines.push(`- Limitations:`);
      for (const limitation of result.score.limitations) {
        lines.push(`  - ${limitation}`);
      }
    }
    for (const audienceScore of result.score.audiences) {
      lines.push(
        `- Audience \`${audienceScore.audience}\` outcome=${audienceScore.parsed.outcomeKind}`,
      );
      for (const metricResult of audienceScore.metrics) {
        lines.push(
          `  - [${metricResult.status}] ${metricResult.metric}${metricResult.zeroTolerance ? ' (zero-tolerance)' : ''}${metricResult.semantic ? ' (semantic)' : ''}: ${metricResult.detail}`,
        );
      }
    }
    lines.push('');
  }

  return `${lines.join('\n').trimEnd()}\n`;
}

/**
 * Run the real-repository evaluation suite.
 * @param argv Process arguments.
 * @returns Process exit code.
 */
export async function main(argv: string[] = process.argv): Promise<number> {
  const startedAt = new Date().toISOString();
  const options = parseRunnerOptions(argv);

  if (!fs.existsSync(options.cliEntry)) {
    throw new Error(
      `Built CLI missing at ${options.cliEntry}. Run pnpm build before eval:real-repo.`,
    );
  }

  const allCases = loadRealRepoEvaluationCases(options.evalRoot);
  const selectedCases = options.caseIds?.length
    ? allCases.filter((evaluationCase) =>
        options.caseIds?.includes(evaluationCase.id),
      )
    : allCases;

  if (!selectedCases.length) {
    throw new Error('No real-repository evaluation cases selected');
  }

  const results: CaseExecutionResult[] = [];
  for (const evaluationCase of selectedCases) {
    try {
      results.push(executeRealRepoCase(evaluationCase, options));
    } catch (error) {
      results.push({
        score: {
          caseId: evaluationCase.id,
          status: 'NOT_EVALUATED',
          zeroToleranceFailed: false,
          audiences: [],
          semanticClassification: {
            evaluated: 0,
            correct: 0,
            incorrect: 0,
            notEvaluated: 0,
          },
          limitations: [
            `Case execution failed: ${error instanceof Error ? error.message : String(error)}`,
          ],
        },
        limitations: [
          `Case execution failed: ${error instanceof Error ? error.message : String(error)}`,
        ],
        commands: [],
        determinism: {
          checked: false,
          matched: null,
          detail: 'NOT_EVALUATED because execution failed',
        },
      });
    }
  }

  const summary = summarizeRealRepoScores(
    results.map((result) => result.score),
  );
  const report = {
    startedAt,
    summary,
    results: results.map((result) => ({
      caseId: result.score.caseId,
      status: result.score.status,
      zeroToleranceFailed: result.score.zeroToleranceFailed,
      semanticClassification: result.score.semanticClassification,
      limitations: result.score.limitations,
      determinism: result.determinism,
      commands: result.commands,
      audiences: result.score.audiences.map((audienceScore) => ({
        audience: audienceScore.audience,
        outcomeKind: audienceScore.parsed.outcomeKind,
        versionLabel: audienceScore.parsed.versionLabel,
        entryCount: audienceScore.parsed.entries.length,
        metrics: audienceScore.metrics,
        markdown: audienceScore.parsed.markdown,
      })),
    })),
  };

  const jsonText = `${JSON.stringify(report, null, 2)}\n`;
  const markdownText = formatReportMarkdown({
    results,
    summary,
    options,
    startedAt,
  });

  process.stdout.write(jsonText);

  if (options.persist) {
    const outputDir = path.resolve(options.outputDir);
    fs.mkdirSync(outputDir, { recursive: true });
    const stamp = startedAt.replaceAll(':', '').replaceAll('.', '-');
    const jsonPath = path.join(outputDir, `real-repo-eval-${stamp}.json`);
    const markdownPath = path.join(outputDir, `real-repo-eval-${stamp}.md`);
    fs.writeFileSync(jsonPath, jsonText, 'utf8');
    fs.writeFileSync(markdownPath, markdownText, 'utf8');
    process.stderr.write(`Wrote ${jsonPath}\nWrote ${markdownPath}\n`);
  }

  // WHY: Semantic classification misses are measured for accuracy reporting but
  // are not themselves a v1 zero-tolerance gate. Exit non-zero only for
  // zero-tolerance correctness failures or a fully unevaluable run.
  if (summary.zeroToleranceFailures > 0) {
    return 1;
  }
  if (summary.notEvaluated === summary.caseCount) {
    return 2;
  }
  return 0;
}

const isDirectExecution =
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1] ?? '')).href;

if (isDirectExecution) {
  main()
    .then((exitCode) => {
      process.exitCode = exitCode;
    })
    .catch((error: unknown) => {
      console.error(error);
      process.exitCode = 1;
    });
}
