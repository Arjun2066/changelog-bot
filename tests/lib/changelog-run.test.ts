import { describe, expect, jest, test } from '@jest/globals';
import {
  executeChangelogRun,
  type ChangelogRunDependencies,
} from '@/lib/changelog-run.js';
import { finalizeChangelogUpdate } from '@/lib/changelog-update.js';
import { buildReleaseDraft } from '@/utils/release-draft.js';
import { runWhyExtraction } from '@/lib/why-extraction.js';
import { validateReleaseResult } from '@/utils/release-validation.js';
import {
  createChangelogRunDeps,
  createMockAppConfig,
  createMockCliOptions,
  createMockLlmOutput,
  createMockProvider,
  createMockReleasePlan,
  resolvedCustomization,
  unresolvedCustomization,
} from '../fixtures/changelog-run.js';
import { buildChangelogLlmOutput } from '@/utils/llm-output.js';
import { EXIT_LLM } from '@/constants/errors.js';
import {
  ChangelogConflictError,
  LlmError,
  mapErrorToExitCode,
} from '@/lib/errors.js';
import { OpenAIProvider } from '@/providers/openai.js';
import {
  diagnosticLeakMarkers,
  unsafeDiagnostic,
} from '../fixtures/http-diagnostics.js';

const cli = createMockCliOptions();
const appConfig = createMockAppConfig();
const provider = createMockProvider();

describe('executeChangelogRun', () => {
  test.each([
    { releaseBody: '', operation: 'changelog generation' },
    {
      releaseBody: "## What's Changed\n- fix: repair export",
      operation: 'title classification',
    },
  ])(
    'keeps $operation HTTP details safe in logs, PR content, and strict errors',
    async ({ releaseBody, operation }) => {
      const config = { apiKey: 'synthetic-bearer-secret', model: 'gpt-4o' };
      const fetchMock = jest
        .spyOn(globalThis, 'fetch')
        .mockImplementation(
          async () =>
            new Response(unsafeDiagnostic.repeat(1_000), { status: 401 }),
        );
      const options = createMockCliOptions({
        releaseBody,
        language: 'en',
        instructions: undefined,
        instructionsFile: undefined,
      });
      const deps = createChangelogRunDeps({
        getProviderRuntimeConfig: jest.fn(() => config),
        providerFactory: jest.fn(() => new OpenAIProvider(config)),
        resolveRunCredentials: jest.fn(async () => ({
          token: 'synthetic-github-token',
          hasProviderKey: true,
        })),
        commitsInRange: jest.fn(() => [
          { sha: 'abcdef1234567890', subject: 'fix: repair export' },
        ]),
        buildChangelogLlmOutput,
      });
      const log = jest.fn<(message: string) => void>();
      const message = `OpenAI ${operation} (HTTP 401): authentication or permission denied`;

      try {
        await executeChangelogRun({
          cli: { ...options, dryRun: true, dryRunJsonReport: true },
          appConfig,
          log,
          deps,
        });
        const logged = log.mock.calls.flat().join('\n');
        expect(logged).toContain(message);
        expect(logged).toContain('"aiUsed": false');

        await executeChangelogRun({
          cli: { ...options, dryRun: false },
          appConfig,
          log,
          deps,
        });
        const prBody = jest.mocked(deps.createPR).mock.calls[0]?.[0].body;
        expect(prBody).toContain(message);

        const strict = executeChangelogRun({
          cli: { ...options, failOnLlmError: true },
          appConfig,
          log,
          deps,
        });
        await expect(strict).rejects.toThrow(LlmError);
        const failure: unknown = await strict.catch((error: unknown) => error);
        expect(mapErrorToExitCode(failure)).toBe(EXIT_LLM);
        expect(failure).toMatchObject({
          message: expect.stringContaining(message),
        });
        expect(failure).not.toHaveProperty('cause');
        expect(deps.createPR).toHaveBeenCalledTimes(1);
        for (const marker of diagnosticLeakMarkers) {
          expect([logged, prBody, String(failure)].join('\n')).not.toContain(
            marker,
          );
        }
      } finally {
        fetchMock.mockRestore();
      }
    },
  );

  test('uses current branch PR metadata for HEAD releases', async () => {
    const log = jest.fn<(message: string) => void>();
    const branchPullRequest = {
      number: 138,
      title: 'feat: add opt-in WHY extraction',
      author: 'nyaomaru',
      url: 'https://github.com/nyaomaru/changelog-bot/pull/138',
    };
    const buildChangelogLlmOutput = jest.fn<
      ChangelogRunDependencies['buildChangelogLlmOutput']
    >(async () => ({
      llm: {
        new_section_markdown: 'generated section',
        pr_title: 'docs(changelog): test',
        pr_body: 'body',
      },
      aiUsed: false,
      fallbackReasons: [],
    }));
    const deps = createChangelogRunDeps({
      resolveReleasePlan: jest.fn(() =>
        createMockReleasePlan({
          releaseRef: 'HEAD',
          version: '1.2.3',
          prevRef: 'v1.2.2',
          date: '2026-06-20',
        }),
      ),
      commitsInRange: jest.fn(() => [
        { sha: 'abcdef1234567890', subject: 'feat: add WHY extraction' },
      ]),
      currentBranch: jest.fn(() => 'feature/why-extraction'),
      fetchPullRequestsForBranch: jest.fn(async () => [branchPullRequest]),
      buildPrMapBySha: jest.fn(() => ({ abcdef1234567890: [138] })),
      buildTitleToPr: jest.fn(() => ({ 'add WHY extraction': 138 })),
      buildChangelogLlmOutput,
      runWhyExtraction: jest.fn<ChangelogRunDependencies['runWhyExtraction']>(
        async (params) => ({
          llm: params.llm,
          diagnostics: {
            enabled: true,
            engine: 'llm',
            selectionDiagnostics: [],
            aiUsed: false,
            targetsFound: 0,
            prBodiesFetched: 0,
            skippedBeforeFetch: 0,
            skippedLowTrust: 0,
            notesRendered: 0,
            fallbackReasons: [],
          },
        }),
      ),
    });

    await executeChangelogRun({
      cli: { ...cli, releaseTag: 'HEAD', language: 'en' },
      appConfig,
      log,
      deps,
    });

    expect(deps.mapCommitsToPrs).not.toHaveBeenCalled();
    expect(buildChangelogLlmOutput).toHaveBeenCalledWith(
      expect.objectContaining({
        pullRequestsBySha: {
          abcdef1234567890: [branchPullRequest],
        },
      }),
    );
  });

  test('uses the captured release boundary throughout HEAD changelog generation', async () => {
    const writeChangelog = jest.fn<(path: string, content: string) => void>();
    const existingChangelog = [
      '# Changelog',
      '',
      '## [Unreleased]',
      '',
      '[Unreleased]: https://github.com/owner/repo/compare/v1.0.0...HEAD',
    ].join('\n');
    const deps = createChangelogRunDeps({
      resolveReleasePlan: jest.fn(() =>
        createMockReleasePlan({
          owner: 'owner',
          releaseRef: 'HEAD',
          compareRef: 'abc123456789',
          prevRef: 'v1.0.0',
          version: '1.1.0',
        }),
      ),
      prepareExistingChangelog: jest.fn(() => existingChangelog),
      commitsInRange: jest.fn(() => [
        { sha: 'abc123456789', subject: 'feat: add export support' },
      ]),
      currentBranch: jest.fn(() => 'feature/export'),
      buildChangelogLlmOutput,
      finalizeChangelogUpdate: jest.fn(finalizeChangelogUpdate),
      writeChangelog,
    });

    await executeChangelogRun({
      cli: createMockCliOptions({
        releaseTag: 'HEAD',
        releaseName: '1.1.0',
        releaseBody: '',
        noAi: true,
        dryRun: false,
        output: 'file',
      }),
      appConfig,
      log: jest.fn(),
      deps,
    });

    expect(deps.gitMergedPRs).toHaveBeenCalledWith(
      'v1.0.0',
      'abc123456789',
      expect.any(String),
    );
    expect(deps.commitsInRange).toHaveBeenCalledWith(
      'v1.0.0',
      'abc123456789',
      expect.any(String),
    );
    expect(deps.fetchPullRequestsForBranch).toHaveBeenCalledWith(
      'owner',
      'repo',
      'feature/export',
      undefined,
      'https://api.github.com',
    );
    expect(deps.finalizeChangelogUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        prevRef: 'v1.0.0',
        releaseRef: 'abc123456789',
        version: '1.1.0',
      }),
    );

    expect(writeChangelog).toHaveBeenCalledTimes(1);
    const lines = writeChangelog.mock.calls[0][1].split('\n');
    const releaseCompareUrl =
      'https://github.com/owner/repo/compare/v1.0.0...abc123456789';
    expect(lines.filter((line) => line.startsWith('[v1.1.0]:'))).toEqual([
      `[v1.1.0]: ${releaseCompareUrl}`,
    ]);
    expect(
      lines.filter((line) => line.startsWith('**Full Changelog**:')),
    ).toEqual([`**Full Changelog**: ${releaseCompareUrl}`]);
    expect(lines.filter((line) => line.startsWith('[Unreleased]:'))).toEqual([
      '[Unreleased]: https://github.com/owner/repo/compare/abc123456789...HEAD',
    ]);
  });

  test('dry-run orchestrates changelog generation without writing or creating a PR', async () => {
    const log = jest.fn<(message: string) => void>();
    const deps = createChangelogRunDeps({
      providerFactory: jest.fn(() => provider),
      gitMergedPRs: jest.fn(() => 'merged prs'),
      commitsInRange: jest.fn(() => [
        { sha: 'abcdef1234567890', subject: 'feat: add CLI dry run' },
      ]),
      resolveCustomInstructionsWithDiagnostics: jest.fn(
        () => resolvedCustomization,
      ),
      buildPrMapBySha: jest.fn(() => ({ abcdef1234567890: [123] })),
      buildTitleToPr: jest.fn(() => ({ 'add CLI dry run': 123 })),
    });

    await executeChangelogRun({ cli, appConfig, log, deps });

    expect(deps.fetchReleaseBody).not.toHaveBeenCalled();
    expect(deps.mapCommitsToPrs).toHaveBeenCalledWith(
      'octo',
      'repo',
      ['abcdef1234567890'],
      undefined,
      'https://api.github.com',
    );
    expect(deps.writeChangelog).not.toHaveBeenCalled();
    expect(deps.createPR).not.toHaveBeenCalled();
    expect(deps.buildChangelogLlmOutput).toHaveBeenCalledWith(
      expect.objectContaining({
        releaseBody: 'release notes from cli',
        language: 'ja',
        customInstructions: 'combined instructions',
        prs: 'merged prs',
        existingChangelog: 'existing changelog',
        provider,
        noAi: false,
        requireProvider: false,
        failOnLlmError: false,
      }),
    );
    expect(log).toHaveBeenNthCalledWith(1, '==== DRY RUN (no PR) ====');
    expect(log).toHaveBeenNthCalledWith(
      2,
      [
        'Provider: openai',
        'Model: mock-openai',
        'AI used: false',
        'Fallback reasons: none',
        'Prompt customization: requested=true, applied=false, sources=inline+file, chars=21/16000, encoding=utf8',
        'Prompt customization file: loaded (.github/changelog-instructions.md)',
        'Prompt customization reason: not applied because provider API key is missing',
        'Metadata lookups: total=1, successful=1, degraded=0',
        'Metadata fallback reasons: none',
      ].join('\n'),
    );
    expect(log).toHaveBeenNthCalledWith(3, '');
    expect(log).toHaveBeenNthCalledWith(4, 'updated changelog');
  });

  test('dry-run can print provider diagnostics as JSON report', async () => {
    const log = jest.fn<(message: string) => void>();
    const deps = createChangelogRunDeps({
      gitMergedPRs: jest.fn(() => 'merged prs'),
      buildChangelogLlmOutput: jest.fn<
        ChangelogRunDependencies['buildChangelogLlmOutput']
      >(async () => ({
        llm: createMockLlmOutput(),
        aiUsed: false,
        fallbackReasons: ['AI disabled by --no-ai'],
      })),
    });

    await executeChangelogRun({
      cli: { ...cli, dryRunJsonReport: true, noAi: true },
      appConfig,
      log,
      deps,
    });

    expect(JSON.parse(log.mock.calls[1][0])).toEqual({
      provider: 'openai',
      model: 'mock-openai',
      aiUsed: false,
      fallbackReasons: ['AI disabled by --no-ai'],
      promptCustomization: {
        ...unresolvedCustomization.diagnostics,
        applied: false,
        reason: 'not requested',
      },
      metadata: {
        totalLookups: 0,
        successfulLookups: 0,
        degradedLookups: 0,
        failureCounts: {
          'not-found': 0,
          'rate-limited': 0,
          unauthenticated: 0,
          'invalid-response': 0,
          'network-error': 0,
        },
        fallbackReasons: [],
      },
    });
  });

  test('dry-run reports when there are no changes in the release range', async () => {
    const log = jest.fn<(message: string) => void>();
    const deps = createChangelogRunDeps({
      buildChangelogLlmOutput: jest.fn<
        ChangelogRunDependencies['buildChangelogLlmOutput']
      >(async () => ({
        llm: createMockLlmOutput({ new_section_markdown: '' }),
        aiUsed: false,
        fallbackReasons: [],
        outcome: {
          kind: 'no-changes',
          version: '1.2.3',
          date: '2026-05-23',
          excludedChanges: [],
        },
      })),
      finalizeChangelogUpdate: jest.fn<
        ChangelogRunDependencies['finalizeChangelogUpdate']
      >(() => ({
        llm: createMockLlmOutput(),
        updated: 'existing changelog',
        status: 'inserted' as const,
      })),
    });

    await executeChangelogRun({
      cli: { ...cli, dryRun: true },
      appConfig,
      log,
      deps,
    });

    expect(deps.writeChangelog).not.toHaveBeenCalled();
    expect(deps.createPR).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledWith('==== DRY RUN (no PR) ====');
    expect(log).toHaveBeenCalledWith(
      'No changes found in release range (v1.2.3)',
    );
  });

  test('dry-run says when the user audience left out every change', async () => {
    const log = jest.fn<(message: string) => void>();
    const filtered = (sha: string) => ({
      change: {
        id: `commit:${sha}` as const,
        title: 'show where output was written to',
        origin: { kind: 'commit' as const, sha },
      },
      reason: 'filtered' as const,
      detail: 'audience:user',
    });
    const deps = createChangelogRunDeps({
      buildChangelogLlmOutput: jest.fn<
        ChangelogRunDependencies['buildChangelogLlmOutput']
      >(async () => ({
        llm: createMockLlmOutput({ new_section_markdown: '' }),
        aiUsed: false,
        fallbackReasons: [],
        outcome: {
          kind: 'no-changes',
          version: '2.0.3',
          date: '2026-11-20',
          excludedChanges: [filtered('cc77c1b'), filtered('cefba8f')],
        },
      })),
      finalizeChangelogUpdate: jest.fn<
        ChangelogRunDependencies['finalizeChangelogUpdate']
      >(() => ({
        llm: createMockLlmOutput(),
        updated: 'existing changelog',
        status: 'inserted' as const,
      })),
    });

    await executeChangelogRun({
      cli: { ...cli, dryRun: true },
      appConfig,
      log,
      deps,
    });

    expect(log).toHaveBeenCalledWith(
      'No user-facing changes found in release range (v2.0.3): 2 changes were left out by --audience user',
    );
    expect(log).not.toHaveBeenCalledWith(
      'No changes found in release range (v2.0.3)',
    );
  });

  test('dry-run with dryRunJsonReport outputs JSON report including outcome for empty release', async () => {
    const log = jest.fn<(message: string) => void>();
    const deps = createChangelogRunDeps({
      buildChangelogLlmOutput: jest.fn<
        ChangelogRunDependencies['buildChangelogLlmOutput']
      >(async () => ({
        llm: createMockLlmOutput({ new_section_markdown: '' }),
        aiUsed: false,
        fallbackReasons: [],
        outcome: {
          kind: 'no-changes',
          version: '1.2.3',
          date: '2026-05-23',
          excludedChanges: [],
        },
      })),
      finalizeChangelogUpdate: jest.fn<
        ChangelogRunDependencies['finalizeChangelogUpdate']
      >(() => ({
        llm: createMockLlmOutput(),
        updated: 'existing changelog',
        status: 'inserted' as const,
      })),
    });

    await executeChangelogRun({
      cli: { ...cli, dryRun: true, dryRunJsonReport: true },
      appConfig,
      log,
      deps,
    });

    expect(deps.writeChangelog).not.toHaveBeenCalled();
    expect(deps.createPR).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledWith('==== DRY RUN (no PR) ====');

    const jsonLogCall = log.mock.calls.find((call) => {
      try {
        const parsed = JSON.parse(call[0]);
        return parsed && typeof parsed === 'object' && 'outcome' in parsed;
      } catch {
        return false;
      }
    });

    expect(jsonLogCall).toBeDefined();
    const parsedReport = JSON.parse(jsonLogCall![0]);
    expect(parsedReport.outcome).toEqual({
      kind: 'no-changes',
      version: '1.2.3',
      date: '2026-05-23',
      excludedChanges: [],
    });
    // Ensure markdown text wasn't output
    expect(log).not.toHaveBeenCalledWith('existing changelog');
    expect(log).not.toHaveBeenCalledWith(
      'No changes found in release range (v1.2.3)',
    );
  });

  test('dry-run JSON report preserves audience:user excludedChanges when all changes are filtered', async () => {
    const log = jest.fn<(message: string) => void>();
    const filtered = (sha: string, title: string) => ({
      change: {
        id: `commit:${sha}` as const,
        title,
        origin: { kind: 'commit' as const, sha },
      },
      reason: 'filtered' as const,
      detail: 'audience:user',
    });
    const excluded = [
      filtered('cc77c1b', 'refactor internal parser'),
      filtered('cefba8f', 'update ci workflow'),
    ];
    const deps = createChangelogRunDeps({
      buildChangelogLlmOutput: jest.fn<
        ChangelogRunDependencies['buildChangelogLlmOutput']
      >(async () => ({
        llm: createMockLlmOutput({ new_section_markdown: '' }),
        aiUsed: false,
        fallbackReasons: ['AI disabled by --no-ai'],
        outcome: {
          kind: 'no-changes',
          version: '2.0.3',
          date: '2026-11-20',
          excludedChanges: excluded,
        },
      })),
      finalizeChangelogUpdate: jest.fn<
        ChangelogRunDependencies['finalizeChangelogUpdate']
      >(() => ({
        llm: createMockLlmOutput(),
        updated: 'existing changelog',
        status: 'inserted' as const,
      })),
    });

    await executeChangelogRun({
      cli: {
        ...cli,
        noAi: true,
        audience: 'user',
        dryRun: true,
        dryRunJsonReport: true,
      },
      appConfig,
      log,
      deps,
    });

    expect(deps.writeChangelog).not.toHaveBeenCalled();
    expect(deps.createPR).not.toHaveBeenCalled();

    const jsonLogCall = log.mock.calls.find((call) => {
      try {
        const parsed = JSON.parse(call[0]);
        return parsed && typeof parsed === 'object' && 'outcome' in parsed;
      } catch {
        return false;
      }
    });

    expect(jsonLogCall).toBeDefined();
    const parsedReport = JSON.parse(jsonLogCall![0]);
    expect(parsedReport.outcome.kind).toBe('no-changes');
    expect(parsedReport.outcome.excludedChanges).toHaveLength(2);
    expect(parsedReport.outcome.excludedChanges).toEqual(excluded);
    expect(
      parsedReport.outcome.excludedChanges.every(
        (entry: { reason: string; detail?: string }) =>
          entry.reason === 'filtered' && entry.detail === 'audience:user',
      ),
    ).toBe(true);
  });

  test('normal mode skips writing changelog and PR creation for empty releases', async () => {
    const log = jest.fn<(message: string) => void>();
    const deps = createChangelogRunDeps({
      resolveRunCredentials: jest.fn(async () => ({
        token: 'mock-token',
        hasProviderKey: false,
      })),
      buildChangelogLlmOutput: jest.fn<
        ChangelogRunDependencies['buildChangelogLlmOutput']
      >(async () => ({
        llm: createMockLlmOutput({ new_section_markdown: '' }),
        aiUsed: false,
        fallbackReasons: [],
        outcome: {
          kind: 'no-changes',
          version: '1.2.3',
          date: '2026-05-23',
          excludedChanges: [],
        },
      })),
      finalizeChangelogUpdate: jest.fn<
        ChangelogRunDependencies['finalizeChangelogUpdate']
      >(() => ({
        llm: createMockLlmOutput(),
        updated: 'existing changelog',
        status: 'inserted' as const,
      })),
    });

    await executeChangelogRun({
      cli: { ...cli, dryRun: false },
      appConfig,
      log,
      deps,
    });

    expect(deps.ensureGithubTokenRequired).not.toHaveBeenCalled();
    expect(deps.writeChangelog).not.toHaveBeenCalled();
    expect(deps.createPR).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledWith(
      'No changes found for release v1.2.3; skipping PR creation.',
    );
  });

  test('multi-change PR range generates categorized sub-changes, attaches distinct WHY notes, and passes validateReleaseResult', async () => {
    // 1. Build draft from a release range containing a multi-change PR
    const commitList = [
      { sha: 'sha1', subject: 'feat: add OAuth login provider' },
      { sha: 'sha2', subject: 'fix: resolve race condition in token refresh' },
    ];
    const pullRequestsBySha = {
      sha1: [
        {
          number: 42,
          title: 'feat: auth and session handling',
          author: 'alice',
          url: 'https://github.com/octo/repo/pull/42',
        },
      ],
      sha2: [
        {
          number: 42,
          title: 'feat: auth and session handling',
          author: 'alice',
          url: 'https://github.com/octo/repo/pull/42',
        },
      ],
    };

    const draft = buildReleaseDraft({
      version: '1.3.0',
      date: '2026-10-19',
      commitList,
      pullRequestsBySha,
      owner: 'octo',
      repo: 'repo',
    });

    // Sub-changes discovered and classified deterministically
    expect(draft.changes).toHaveLength(2);
    expect(draft.changes[0].id).toBe('pr:42:c1');
    expect(draft.changes[0].title).toBe('add OAuth login provider');
    expect(draft.assignments['pr:42:c1']).toBe('Added');

    expect(draft.changes[1].id).toBe('pr:42:c2');
    expect(draft.changes[1].title).toBe(
      'resolve race condition in token refresh',
    );
    expect(draft.assignments['pr:42:c2']).toBe('Fixed');

    // Source commits properly recorded in excludedChanges
    expect(draft.excludedChanges).toHaveLength(2);
    expect(draft.excludedChanges[0].change.id).toBe('commit:sha1');
    expect(draft.excludedChanges[0].reason).toBe('collapsed-into-pr');
    expect(draft.excludedChanges[1].change.id).toBe('commit:sha2');
    expect(draft.excludedChanges[1].reason).toBe('collapsed-into-pr');

    // Pre-transform ledger accounting satisfies validateReleaseResult
    const initialOutcome = validateReleaseResult(draft);
    expect(initialOutcome.kind).toBe('release');

    // 2. Run WHY extraction to enrich sub-changes with distinct rationale
    const selectedProvider: typeof provider = {
      ...provider,
      extractWhyNotes: jest.fn(async () => ({
        items: [
          {
            prNumber: 42,
            changeId: 'pr:42:c1',
            why: 'Enables single sign-on across enterprise identity providers.',
            confidence: 'high' as const,
          },
          {
            prNumber: 42,
            changeId: 'pr:42:c2',
            why: 'Prevents intermittent session drops during concurrent token refreshes.',
            confidence: 'high' as const,
          },
        ],
      })),
    };

    const fetchPRDetails = jest.fn(async () => ({
      status: 'success' as const,
      data: {
        number: 42,
        title: 'feat: auth and session handling',
        body: [
          '## Why',
          '',
          'Because OAuth enables single sign-on across enterprise identity providers, and token refresh locking is needed to prevent intermittent session drops during concurrent refreshes.',
        ].join('\n'),
        author: 'alice',
        url: 'https://github.com/octo/repo/pull/42',
      },
    }));

    const whyResult = await runWhyExtraction({
      cli: {
        ...cli,
        why: true,
        whyLabel: 'Why',
      },
      llm: {
        new_section_markdown: '',
        pr_title: 'docs(changelog): 1.3.0',
        pr_body: 'Generated changelog.',
      },
      draft,
      changelogAiUsed: true,
      provider: selectedProvider,
      hasProviderKey: true,
      owner: 'octo',
      repo: 'repo',
      token: 'token',
      githubApiBase: 'https://api.github.com',
      fetchPRDetails,
    });

    // Single PR fetch performed
    expect(fetchPRDetails).toHaveBeenCalledTimes(1);

    // Each sub-change receives its distinct WHY note
    expect(draft.changes[0].why).toBe(
      'Enables single sign-on across enterprise identity providers.',
    );
    expect(draft.changes[1].why).toBe(
      'Prevents intermittent session drops during concurrent token refreshes.',
    );

    // Both sections rendered with their respective sub-change bullets and notes
    expect(whyResult.llm.new_section_markdown).toContain('### Added');
    expect(whyResult.llm.new_section_markdown).toContain(
      '- add OAuth login provider by @alice in [#42](https://github.com/octo/repo/pull/42)',
    );
    expect(whyResult.llm.new_section_markdown).toContain(
      '  - Why: Enables single sign-on across enterprise identity providers.',
    );

    expect(whyResult.llm.new_section_markdown).toContain('### Fixed');
    expect(whyResult.llm.new_section_markdown).toContain(
      '- resolve race condition in token refresh by @alice in [#42](https://github.com/octo/repo/pull/42)',
    );
    expect(whyResult.llm.new_section_markdown).toContain(
      '  - Why: Prevents intermittent session drops during concurrent token refreshes.',
    );

    // Fully validated ReleaseResult after WHY enrichment
    const finalOutcome = validateReleaseResult(draft);
    expect(finalOutcome.kind).toBe('release');
  });

  test('dry-run JSON report with WHY enabled merges metadata into top-level and keeps why clean', async () => {
    const log = jest.fn<(message: string) => void>();
    const whyMetadataDiagnostics = {
      totalLookups: 2,
      successfulLookups: 1,
      degradedLookups: 1,
      failureCounts: {
        'not-found': 0,
        'rate-limited': 1,
        unauthenticated: 0,
        'invalid-response': 0,
        'network-error': 0,
      },
      fallbackReasons: ['Skipped PR #42: GitHub API rate limit reached'],
    };

    const deps = createChangelogRunDeps({
      resolveReleasePlan: jest.fn(() =>
        createMockReleasePlan({ date: '2026-06-20' }),
      ),
      resolveRunCredentials: jest.fn(async () => ({
        token: undefined,
        hasProviderKey: true,
      })),
      buildChangelogLlmOutput: jest.fn(async () => ({
        llm: createMockLlmOutput(),
        aiUsed: true,
        fallbackReasons: [],
      })),
      runWhyExtraction: jest.fn(async (params) => ({
        llm: params.llm,
        diagnostics: {
          enabled: true,
          engine: 'llm',
          selectionDiagnostics: [],
          aiUsed: false,
          targetsFound: 1,
          prBodiesFetched: 1,
          skippedBeforeFetch: 0,
          skippedLowTrust: 0,
          notesRendered: 0,
          fallbackReasons: [],
        },
        metadataDiagnostics: whyMetadataDiagnostics,
      })),
    });

    await executeChangelogRun({
      cli: { ...cli, dryRunJsonReport: true, why: true },
      appConfig,
      log,
      deps,
    });

    const parsed = JSON.parse(log.mock.calls[1][0]);
    expect(parsed.why).toBeDefined();
    expect(parsed.why.metadataDiagnostics).toBeUndefined();
    expect(parsed.metadata).toEqual(
      expect.objectContaining({
        totalLookups: 2,
        successfulLookups: 1,
        degradedLookups: 1,
        failureCounts: expect.objectContaining({
          'rate-limited': 1,
        }),
        fallbackReasons: ['Skipped PR #42: GitHub API rate limit reached'],
      }),
    );
  });

  test('dry-run for HEAD release skips release body lookup and avoids false degraded 404', async () => {
    const log = jest.fn<(message: string) => void>();
    const fetchReleaseBody = jest.fn(async () => '');
    const deps = createChangelogRunDeps({
      resolveReleasePlan: jest.fn(() =>
        createMockReleasePlan({
          releaseRef: 'HEAD',
          version: '1.2.3',
          prevRef: 'v1.2.2',
          date: '2026-06-20',
        }),
      ),
      fetchReleaseBody,
    });

    await executeChangelogRun({
      cli: { ...cli, releaseTag: 'HEAD', dryRunJsonReport: true },
      appConfig,
      log,
      deps,
    });

    const parsed = JSON.parse(log.mock.calls[1][0]);
    expect(fetchReleaseBody).not.toHaveBeenCalled();
    expect(parsed.metadata.degradedLookups).toBe(0);
    expect(parsed.metadata.failureCounts['not-found']).toBe(0);
    expect(parsed.metadata.fallbackReasons).toEqual([]);
  });

  test('delivers file destination by updating changelog file without creating PR', async () => {
    const log = jest.fn<(message: string) => void>();
    const deps = createChangelogRunDeps({
      resolveReleasePlan: jest.fn(() =>
        createMockReleasePlan({ date: '2026-06-20' }),
      ),
      commitsInRange: jest.fn(() => [
        { sha: 'abcdef1', subject: 'feat: new feature' },
      ]),
      prepareExistingChangelog: jest.fn(() => '# Changelog'),
      buildChangelogLlmOutput: jest.fn(async () => ({
        llm: createMockLlmOutput(),
        aiUsed: false,
        fallbackReasons: [],
        outcome: {
          kind: 'release',
          result: {
            version: '1.2.3',
            date: '2026-06-20',
            changes: [],
            assignments: {},
            excludedChanges: [],
            sourceChanges: [],
          },
        },
      })),
      finalizeChangelogUpdate: jest.fn((params) => ({
        llm: params.llm,
        updated: '# Changelog\n\n## 1.2.3\n- feat: new feature',
        status: 'inserted' as const,
      })),
    });

    await executeChangelogRun({
      cli: { ...cli, dryRun: false, output: 'file' },
      appConfig,
      log,
      deps,
    });

    expect(deps.ensureGithubTokenRequired).not.toHaveBeenCalled();
    expect(deps.writeChangelog).toHaveBeenCalledWith(
      'CHANGELOG.md',
      '# Changelog\n\n## 1.2.3\n- feat: new feature',
    );
    expect(deps.createPR).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledWith('Updated CHANGELOG.md for release v1.2.3');
  });

  test('delivers stdout destination by writing section markdown without file or git mutations', async () => {
    const log = jest.fn<(message: string) => void>();
    const writeStdout = jest.fn();
    const deps = createChangelogRunDeps({
      resolveReleasePlan: jest.fn(() =>
        createMockReleasePlan({ date: '2026-06-20' }),
      ),
      commitsInRange: jest.fn(() => [
        { sha: 'abcdef1', subject: 'feat: new feature' },
      ]),
      prepareExistingChangelog: jest.fn(() => '# Changelog'),
      buildChangelogLlmOutput: jest.fn(async () => ({
        llm: createMockLlmOutput({
          new_section_markdown: '## 1.2.3\n- feat: new feature',
        }),
        aiUsed: false,
        fallbackReasons: [],
        outcome: {
          kind: 'release',
          result: {
            version: '1.2.3',
            date: '2026-06-20',
            changes: [],
            assignments: {},
            excludedChanges: [],
            sourceChanges: [],
          },
        },
      })),
      finalizeChangelogUpdate: jest.fn((params) => ({
        llm: params.llm,
        updated: '# Changelog\n\n## 1.2.3\n- feat: new feature',
        status: 'inserted' as const,
      })),
      writeStdout,
    });

    await executeChangelogRun({
      cli: { ...cli, dryRun: false, output: 'stdout' },
      appConfig,
      log,
      deps,
    });

    expect(deps.ensureGithubTokenRequired).not.toHaveBeenCalled();
    expect(deps.writeChangelog).not.toHaveBeenCalled();
    expect(deps.createPR).not.toHaveBeenCalled();
    expect(writeStdout).toHaveBeenCalledWith('## 1.2.3\n- feat: new feature');
    expect(log).not.toHaveBeenCalled();
  });

  test('delivers stdout destination with real finalization including compare links and full changelog', async () => {
    const log = jest.fn<(message: string) => void>();
    const writeStdout = jest.fn();
    const existingChangelog = [
      '# Changelog',
      '',
      '## [1.2.2] - 2026-06-01',
      '- chore: previous work',
      '',
      '[1.2.2]: https://github.com/octo/repo/compare/v1.2.1...v1.2.2',
    ].join('\n');

    const deps = createChangelogRunDeps(
      {
        resolveReleasePlan: jest.fn(() =>
          createMockReleasePlan({ date: '2026-06-20' }),
        ),
        commitsInRange: jest.fn(() => [
          { sha: 'abcdef1', subject: 'feat: new feature' },
        ]),
        prepareExistingChangelog: jest.fn(() => existingChangelog),
        buildChangelogLlmOutput: jest.fn(async () => ({
          llm: createMockLlmOutput({
            new_section_markdown: '## 1.2.3\n- feat: new feature',
            insert_after_anchor: '# Changelog\n\n',
          }),
          aiUsed: false,
          fallbackReasons: [],
          outcome: {
            kind: 'release',
            result: {
              version: '1.2.3',
              date: '2026-06-20',
              changes: [],
              assignments: {},
              excludedChanges: [],
              sourceChanges: [],
            },
          },
        })),
        writeStdout,
      },
      { useRealFinalization: true },
    );

    await executeChangelogRun({
      cli: { ...cli, dryRun: false, output: 'stdout' },
      appConfig,
      log,
      deps,
    });

    expect(deps.ensureGithubTokenRequired).not.toHaveBeenCalled();
    expect(deps.writeChangelog).not.toHaveBeenCalled();
    expect(deps.createPR).not.toHaveBeenCalled();
    expect(writeStdout).toHaveBeenCalledTimes(1);
    const stdoutOutput = writeStdout.mock.calls[0][0];
    expect(stdoutOutput).toContain('## [v1.2.3]');
    expect(stdoutOutput).toContain('- feat: new feature');
    expect(stdoutOutput).toContain(
      '[v1.2.3]: https://github.com/octo/repo/compare/v1.2.2...v1.2.3',
    );
    expect(stdoutOutput).toContain(
      '**Full Changelog**: https://github.com/octo/repo/compare/v1.2.2...v1.2.3',
    );
    expect(log).not.toHaveBeenCalled();
  });

  test('writes a user-audience release while preserving previous releases', async () => {
    const log = jest.fn<(message: string) => void>();
    const writeChangelog = jest.fn<(path: string, content: string) => void>();

    const existingChangelog = [
      '# Changelog',
      '',
      '## [Unreleased]',
      '',
      '## [v1.2.2] - 2026-05-01',
      '',
      '### Added',
      '- previous release feature',
    ].join('\n');

    const deps = createChangelogRunDeps(
      {
        prepareExistingChangelog: jest.fn(() => existingChangelog),
        commitsInRange: jest.fn(() => [
          { sha: 'abcdef1', subject: 'feat: add export support' },
          { sha: 'abcdef2', subject: 'chore: update internal tooling' },
        ]),
        buildChangelogLlmOutput,
        writeChangelog,
      },
      { useRealFinalization: true },
    );

    await executeChangelogRun({
      cli: createMockCliOptions({
        audience: 'user',
        output: 'file',
        dryRun: false,
        noAi: true,
        releaseBody: '',
      }),
      appConfig,
      log,
      deps,
    });

    expect(writeChangelog).toHaveBeenCalledTimes(1);
    expect(writeChangelog).toHaveBeenCalledWith(
      'CHANGELOG.md',
      expect.any(String),
    );

    const written = writeChangelog.mock.calls[0][1];

    expect(written).toContain('## [v1.2.3] - 2026-05-23');
    expect(written).toContain('add export support');
    expect(written).not.toContain('update internal tooling');

    expect(written).toContain('## [v1.2.2] - 2026-05-01');
    expect(written).toContain('previous release feature');

    expect(deps.createPR).not.toHaveBeenCalled();
  });

  // WHY: Regenerating an existing version used to replace it. Without
  // provenance, differing content may be handwritten, so the run now stops
  // with a conflict and leaves the file untouched (compatibility change).
  test('refuses to regenerate an existing version whose content differs', async () => {
    const log = jest.fn<(message: string) => void>();
    const writeChangelog = jest.fn<(path: string, content: string) => void>();

    const existingChangelog = [
      '# Changelog',
      '',
      '## [Unreleased]',
      '',
      '## [v1.2.3] - 2026-05-10',
      '',
      '### Added',
      '- old all-audience feature',
      '',
      '### Chore',
      '- old internal tooling',
      '',
      '## [v1.2.2] - 2026-05-01',
      '',
      '### Added',
      '- previous release feature',
    ].join('\n');

    const deps = createChangelogRunDeps(
      {
        prepareExistingChangelog: jest.fn(() => existingChangelog),
        commitsInRange: jest.fn(() => [
          { sha: 'abcdef1', subject: 'feat: add export support' },
          { sha: 'abcdef2', subject: 'chore: update internal tooling' },
        ]),
        buildChangelogLlmOutput,
        writeChangelog,
      },
      { useRealFinalization: true },
    );

    await expect(
      executeChangelogRun({
        cli: createMockCliOptions({
          audience: 'user',
          output: 'file',
          dryRun: false,
          noAi: true,
          releaseBody: '',
        }),
        appConfig,
        log,
        deps,
      }),
    ).rejects.toThrow(ChangelogConflictError);

    expect(writeChangelog).not.toHaveBeenCalled();
    expect(deps.createPR).not.toHaveBeenCalled();
  });

  test('skips changelog writing and PR creation when all changes are filtered', async () => {
    const log = jest.fn<(message: string) => void>();
    const writeChangelog = jest.fn<(path: string, content: string) => void>();
    const createPR = jest.fn(async () => 1);

    const existingChangelog = [
      '# Changelog',
      '',
      '## [Unreleased]',
      '',
      '## [v1.2.2] - 2026-05-01',
      '',
      '- previous release feature',
    ].join('\n');

    const deps = createChangelogRunDeps(
      {
        prepareExistingChangelog: jest.fn(() => existingChangelog),
        commitsInRange: jest.fn(() => [
          { sha: 'abcdef2', subject: 'chore: update internal tooling' },
        ]),
        buildChangelogLlmOutput,
        writeChangelog,
        createPR,
      },
      { useRealFinalization: true },
    );

    await executeChangelogRun({
      cli: createMockCliOptions({
        audience: 'user',
        output: 'pull-request',
        dryRun: false,
        noAi: true,
        releaseBody: '',
      }),
      appConfig,
      log,
      deps,
    });

    expect(writeChangelog).not.toHaveBeenCalled();
    expect(createPR).not.toHaveBeenCalled();
    expect(deps.ensureGithubTokenRequired).not.toHaveBeenCalled();

    expect(log).toHaveBeenCalledWith(
      'No user-facing changes found for release v1.2.3: 1 change was left out by --audience user; skipping PR creation.',
    );
  });

  test('dry-run counts the commits the user audience left out of a release range', async () => {
    const log = jest.fn<(message: string) => void>();

    const deps = createChangelogRunDeps(
      {
        prepareExistingChangelog: jest.fn(() => '# Changelog\n'),
        commitsInRange: jest.fn(() => [
          { sha: 'cc77c1b', subject: 'show where output was written to' },
          {
            sha: 'cefba8f',
            subject: 'show no files attatched instead of blank',
          },
          { sha: '9d1e0a2', subject: 'update package version to v2.0.3' },
        ]),
        buildChangelogLlmOutput,
      },
      { useRealFinalization: true },
    );

    await executeChangelogRun({
      cli: createMockCliOptions({
        audience: 'user',
        dryRun: true,
        noAi: true,
        releaseBody: '',
      }),
      appConfig,
      log,
      deps,
    });

    expect(deps.writeChangelog).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledWith(
      'No user-facing changes found in release range (v1.2.3): 3 changes were left out by --audience user',
    );
  });
});
