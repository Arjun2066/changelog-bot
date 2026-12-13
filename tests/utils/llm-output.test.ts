// @ts-nocheck
import { describe, expect, test, jest } from '@jest/globals';
import { SECTION_CHORE } from '@/constants/changelog.js';
// With ESM + ts-jest, mock modules before importing the SUT using unstable_mockModule.
await jest.unstable_mockModule('@/utils/classify.js', () => ({
  classifyChanges: jest.fn(async () => ({
    assignments: { 'release-note:0': 'Added' },
    diagnostics: [],
  })),
}));

const { buildChangelogLlmOutput } = await import('@/utils/llm-output.js');
const { LlmError } = await import('@/lib/errors.js');
const { classifyChangesWithFallback } =
  await import('@/providers/classification.js');
const { OpenAIProvider } = await import('@/providers/openai.js');

const mockProvider = {
  name: 'openai',
  modelName: 'mock',
  supports: {
    jsonMode: true,
    streaming: false,
    reasoning: false,
    maxOutputTokens: 1000,
  },
  generate: async () => {
    throw new Error('Unexpected model call');
  },
  classifyChanges: async (changes) => ({
    assignments: Object.fromEntries(changes.map(({ id }) => [id, 'Added'])),
    diagnostics: [],
  }),
};

const mockProviderConfig = {
  apiKey: undefined,
  model: 'mock-model',
};

function buildBaseParams(overrides = {}) {
  return {
    owner: 'octo',
    repo: 'repo',
    version: '1.0.0',
    date: '2024-01-01',
    releaseRef: 'v1.0.0',
    prevRef: 'v0.9.0',
    releaseBody: '',
    language: 'en',
    existingChangelog: '',
    commitList: [],
    prs: '',
    prMapBySha: {},
    titleToPr: {},
    provider: mockProvider,
    providerConfig: mockProviderConfig,
    hasProviderKey: false,
    token: undefined,
    githubApiBase: 'https://api.github.com',
    noAi: false,
    requireProvider: false,
    failOnLlmError: false,
    ...overrides,
  };
}

describe('llm-output', () => {
  test('falls back when no provider key and no release notes', async () => {
    const result = await buildChangelogLlmOutput(
      buildBaseParams({
        commitList: [{ sha: 'abcdef1', subject: 'feat: add feature' }],
      }),
    );

    expect(result.fallbackReasons).toContain(
      'Missing API key for provider: openai',
    );
    expect(result.llm.pr_body).toContain('Auto-generated CHANGELOG (fallback)');
    expect(result.llm.pr_body).toContain('Generated without LLM');
    expect(result.llm.new_section_markdown).toContain(
      '## [v1.0.0] - 2024-01-01',
    );
    expect(result.llm.new_section_markdown).toContain('### Added');
    expect(result.llm.new_section_markdown).toContain('- add feature');
  });

  test('builds output from release notes without a provider key', async () => {
    const result = await buildChangelogLlmOutput(
      buildBaseParams({
        releaseBody: "## What's Changed\n- Add feature\n",
      }),
    );

    expect(result.fallbackReasons).toContain(
      'Used GitHub Release Notes as the source (no model call)',
    );
    expect(result.llm.pr_body).toContain('Generated without LLM');
    expect(result.llm.new_section_markdown).toContain(
      '## [v1.0.0] - 2024-01-01',
    );
    expect(result.llm.new_section_markdown).toContain('### Added');
    expect(result.llm.new_section_markdown).toContain('- Add feature');
  });

  test('classifies duplicate titles independently by stable ID', async () => {
    const classifyChanges = jest.fn(async () => ({
      assignments: {
        'release-note:0': 'Added',
        'release-note:1': 'Fixed',
      },
      diagnostics: [],
    }));

    const result = await buildChangelogLlmOutput(
      buildBaseParams({
        releaseBody: [
          "## What's Changed",
          '- Surface status',
          '- Surface status',
        ].join('\n'),
        provider: { ...mockProvider, classifyChanges },
        hasProviderKey: true,
      }),
    );

    expect(classifyChanges).toHaveBeenCalledWith(
      [
        { id: 'release-note:0', title: 'Surface status' },
        { id: 'release-note:1', title: 'Surface status' },
      ],
      { throwOnError: true },
    );
    expect(result.llm.new_section_markdown).toContain(
      '### Added\n\n- Surface status',
    );
    expect(result.llm.new_section_markdown).toContain(
      '### Fixed\n\n- Surface status',
    );
    expect(
      result.llm.new_section_markdown.match(/- Surface status/g),
    ).toHaveLength(2);
  });

  test('classifies and renders a repeated explicit PR only once', async () => {
    const classifyChanges = jest.fn(async () => ({
      assignments: { 'pr:42': 'Added' },
      diagnostics: [],
    }));

    const result = await buildChangelogLlmOutput(
      buildBaseParams({
        releaseBody: [
          "## What's Changed",
          '- feat: Add export support by @alice in #42',
          '- feat: Add export support by @alice in #42',
        ].join('\n'),
        provider: { ...mockProvider, classifyChanges },
        hasProviderKey: true,
      }),
    );

    expect(classifyChanges).toHaveBeenCalledWith(
      [{ id: 'pr:42', title: 'feat: Add export support' }],
      { throwOnError: true },
    );
    expect(
      result.llm.new_section_markdown.match(/- Add export support/g),
    ).toHaveLength(1);
    expect(result.fallbackReasons.join('\n')).not.toContain(
      'LLM classification failed',
    );
  });

  test('deduplicates PRs resolved from titles before classification', async () => {
    const classifyChanges = jest.fn(async () => ({
      assignments: { 'release-note:0': 'Added' },
      diagnostics: [],
    }));

    const result = await buildChangelogLlmOutput(
      buildBaseParams({
        releaseBody: [
          "## What's Changed",
          '- Add export support by @alice',
          '- Add export support by @alice',
        ].join('\n'),
        titleToPr: { 'add export support': 42 },
        provider: { ...mockProvider, classifyChanges },
        hasProviderKey: true,
      }),
    );

    expect(classifyChanges).toHaveBeenCalledWith(
      [{ id: 'release-note:0', title: 'Add export support' }],
      { throwOnError: true },
    );
    expect(
      result.llm.new_section_markdown.match(/- Add export support/g),
    ).toHaveLength(1);
    expect(result.llm.new_section_markdown).toContain(
      '[#42](https://github.com/octo/repo/pull/42)',
    );
  });

  test('records omitted classification IDs and renders their fallback', async () => {
    const classifyChanges = jest.fn((changes, options) =>
      classifyChangesWithFallback({
        changes,
        hasApiKey: true,
        options,
        request: async () => JSON.stringify({ 'release-note:0': 'Added' }),
        invalidResponseMessage: 'Invalid provider response',
      }),
    );

    const result = await buildChangelogLlmOutput(
      buildBaseParams({
        releaseBody: [
          "## What's Changed",
          '- Add export',
          '- Routine maintenance',
        ].join('\n'),
        provider: { ...mockProvider, classifyChanges },
        hasProviderKey: true,
      }),
    );

    expect(result.fallbackReasons).toContain(
      'Classification response omitted 1 change ID(s): release-note:1; used deterministic fallback',
    );
    expect(result.llm.new_section_markdown).toContain('- Routine maintenance');
  });

  test('no-ai uses release notes without provider classification', async () => {
    const classifyChanges = jest.fn(async () => {
      throw new Error('classification should be skipped');
    });

    const result = await buildChangelogLlmOutput(
      buildBaseParams({
        releaseBody: "## What's Changed\n- Add feature\n",
        provider: { ...mockProvider, classifyChanges },
        hasProviderKey: true,
        noAi: true,
      }),
    );

    expect(classifyChanges).not.toHaveBeenCalled();
    expect(result.aiUsed).toBe(false);
    expect(result.fallbackReasons).toEqual(
      expect.arrayContaining([
        'AI disabled by --no-ai',
        'Used GitHub Release Notes as the source (no model call)',
      ]),
    );
    expect(result.llm.pr_body).toContain('Generated without LLM');
    expect(result.llm.new_section_markdown).toContain('- Add feature');
  });

  test('no-ai applies breaking precedence to scoped conventional titles', async () => {
    const result = await buildChangelogLlmOutput(
      buildBaseParams({
        releaseBody:
          "## What's Changed\n- feat(core)!: Replace the output contract\n",
        noAi: true,
      }),
    );

    expect(result.llm.new_section_markdown).toContain(
      '### Breaking Changes\n\n- Replace the output contract',
    );
    expect(result.llm.new_section_markdown).not.toContain('### Added');
  });

  test('provider output cannot override a breaking source marker', async () => {
    const classifyChanges = jest.fn(async () => ({
      assignments: { 'release-note:0': 'Added' },
      diagnostics: [],
    }));
    const result = await buildChangelogLlmOutput(
      buildBaseParams({
        releaseBody: "## What's Changed\n- fix(api)!: Remove legacy parsing\n",
        provider: { ...mockProvider, classifyChanges },
        hasProviderKey: true,
      }),
    );

    expect(result.llm.new_section_markdown).toContain(
      '### Breaking Changes\n\n- Remove legacy parsing',
    );
    expect(result.llm.new_section_markdown).not.toContain('### Fixed');
  });

  test('require-provider fails when the selected provider has no key', async () => {
    await expect(
      buildChangelogLlmOutput(
        buildBaseParams({
          releaseBody: "## What's Changed\n- Add feature\n",
          requireProvider: true,
        }),
      ),
    ).rejects.toThrow(LlmError);
  });

  test('preserves custom release-note sections when no items are parsed', async () => {
    const whatsNewHeading = 'What\u2019s New \u{1F680}';
    const result = await buildChangelogLlmOutput(
      buildBaseParams({
        releaseBody: [
          `## ${whatsNewHeading}`,
          'Introduces the `assert` helper and usage examples.',
          '',
          '**Full Changelog**: v0.9.0...v1.0.0',
        ].join('\n'),
      }),
    );

    expect(result.fallbackReasons).toContain(
      'Used GitHub Release Notes as the source (no model call)',
    );
    expect(result.llm.new_section_markdown).toContain(
      '## [v1.0.0] - 2024-01-01',
    );
    expect(result.llm.new_section_markdown).toContain(`### ${whatsNewHeading}`);
    expect(result.llm.new_section_markdown).toContain(
      'Introduces the `assert` helper and usage examples.',
    );
    expect(result.llm.new_section_markdown).toContain(
      '**Full Changelog**: https://github.com/octo/repo/compare/v0.9.0...v1.0.0',
    );
  });

  test('keeps fallback note when provider key exists but release notes have no items', async () => {
    const result = await buildChangelogLlmOutput(
      buildBaseParams({
        releaseBody: [
          '## What\u2019s New',
          'User-facing highlights only.',
          '',
          '**Full Changelog**: v0.9.0...v1.0.0',
        ].join('\n'),
        hasProviderKey: true,
      }),
    );

    expect(result.aiUsed).toBe(false);
    expect(result.llm.pr_body).toContain('Generated without LLM');
    expect(result.llm.new_section_markdown).toContain('### What\u2019s New');
  });

  test('uses model path when custom instructions are set with release notes', async () => {
    const generate = jest.fn(async (input) => ({
      changes: {
        'release-note:0': { title: 'Customized output' },
      },
      new_section_markdown: `## [v${input.version}] - ${input.date}\n### Added\n- Customized output`,
      insert_after_anchor: '## [Unreleased]',
      pr_title: `docs(changelog): ${input.version}`,
      pr_body: 'Customized changelog.',
      labels: ['changelog'],
    }));
    const providerWithModel = { ...mockProvider, generate };

    const result = await buildChangelogLlmOutput(
      buildBaseParams({
        releaseBody: "## What's Changed\n- Add feature\n",
        customInstructions: 'Write in Japanese.',
        provider: providerWithModel,
        providerConfig: { apiKey: 'sk-test', model: 'mock-model' },
        hasProviderKey: true,
      }),
    );

    expect(generate).toHaveBeenCalledWith(
      expect.objectContaining({
        releaseBody: "## What's Changed\n- Add feature\n",
        customInstructions: 'Write in Japanese.',
      }),
    );
    expect(result.aiUsed).toBe(true);
    expect(result.fallbackReasons).not.toContain(
      'Used GitHub Release Notes as the source (no model call)',
    );
    expect(result.llm.new_section_markdown).toContain('Customized output');
  });

  test('uses model path when non-default language is set with release notes', async () => {
    const generate = jest.fn(async (input) => ({
      changes: {
        'release-note:0': { title: '日本語の出力' },
      },
      new_section_markdown: `## [v${input.version}] - ${input.date}\n### Added\n- 日本語の出力`,
      insert_after_anchor: '## [Unreleased]',
      pr_title: `docs(changelog): ${input.version}`,
      pr_body: 'Localized changelog.',
      labels: ['changelog'],
    }));
    const providerWithModel = { ...mockProvider, generate };

    const result = await buildChangelogLlmOutput(
      buildBaseParams({
        releaseBody: "## What's Changed\n- Add feature\n",
        language: 'ja',
        provider: providerWithModel,
        providerConfig: { apiKey: 'sk-test', model: 'mock-model' },
        hasProviderKey: true,
      }),
    );

    expect(generate).toHaveBeenCalledWith(
      expect.objectContaining({
        releaseBody: "## What's Changed\n- Add feature\n",
        language: 'ja',
      }),
    );
    expect(result.aiUsed).toBe(true);
    expect(result.fallbackReasons).not.toContain(
      'Used GitHub Release Notes as the source (no model call)',
    );
    expect(result.llm.new_section_markdown).toContain('日本語の出力');
  });

  test('falls back when mocked provider generation fails by default', async () => {
    const generate = jest.fn(async () => {
      throw new Error('provider down');
    });
    const providerWithFailure = { ...mockProvider, generate };

    const result = await buildChangelogLlmOutput(
      buildBaseParams({
        commitList: [{ sha: 'abcdef1', subject: 'fix: patch bug' }],
        provider: providerWithFailure,
        providerConfig: { apiKey: 'sk-test', model: 'mock-model' },
        hasProviderKey: true,
      }),
    );

    expect(generate).toHaveBeenCalled();
    expect(result.aiUsed).toBe(false);
    expect(result.fallbackReasons.join('\n')).toContain(
      'LLM generation failed: Provider request or response processing failed',
    );
    expect(result.llm.new_section_markdown).toContain('### Fixed');
  });

  test('fail-on-llm-error throws when mocked provider generation fails', async () => {
    const generate = jest.fn(async () => {
      throw new Error('provider down');
    });
    const providerWithFailure = { ...mockProvider, generate };

    await expect(
      buildChangelogLlmOutput(
        buildBaseParams({
          commitList: [{ sha: 'abcdef1', subject: 'fix: patch bug' }],
          provider: providerWithFailure,
          providerConfig: { apiKey: 'sk-test', model: 'mock-model' },
          hasProviderKey: true,
          failOnLlmError: true,
        }),
      ),
    ).rejects.toThrow(LlmError);
  });

  test('fail-on-llm-error throws when mocked release-note classification fails', async () => {
    const classifyChanges = jest.fn(async () => {
      throw new Error('classifier down');
    });

    await expect(
      buildChangelogLlmOutput(
        buildBaseParams({
          releaseBody: "## What's Changed\n- Add feature\n",
          provider: { ...mockProvider, classifyChanges },
          hasProviderKey: true,
          failOnLlmError: true,
        }),
      ),
    ).rejects.toThrow(LlmError);
  });

  test('fail-on-llm-error throws when classification omits a change ID', async () => {
    const classifyChanges = jest.fn((changes, options) =>
      classifyChangesWithFallback({
        changes,
        hasApiKey: true,
        options,
        request: async () => JSON.stringify({ 'release-note:0': 'Added' }),
        invalidResponseMessage: 'Invalid provider response',
      }),
    );

    await expect(
      buildChangelogLlmOutput(
        buildBaseParams({
          releaseBody: [
            "## What's Changed",
            '- Add feature',
            '- Routine maintenance',
          ].join('\n'),
          provider: { ...mockProvider, classifyChanges },
          hasProviderKey: true,
          failOnLlmError: true,
        }),
      ),
    ).rejects.toThrow(LlmError);
  });

  test('treats legacy response missing changes property as generation failure rather than silent empty success', async () => {
    const generate = jest.fn(async () => ({
      new_section_markdown: '### Added\n- Hallucinated markdown',
      pr_title: 'docs: release',
      pr_body: 'summary',
    }));
    const providerWithLegacyOutput = { ...mockProvider, generate };

    const result = await buildChangelogLlmOutput(
      buildBaseParams({
        commitList: [{ sha: 'abcdef1', subject: 'feat: add feature' }],
        provider: providerWithLegacyOutput,
        providerConfig: { apiKey: 'sk-test', model: 'mock-model' },
        hasProviderKey: true,
      }),
    );

    expect(generate).toHaveBeenCalled();
    expect(result.aiUsed).toBe(false);
    expect(result.fallbackReasons.join('\n')).toContain(
      'LLM generation failed: LLM output did not match editorial schema',
    );
    // Preserves the deterministic draft baseline
    expect(result.llm.new_section_markdown).toContain('- add feature');
    expect(result.llm.new_section_markdown).not.toContain(
      'Hallucinated markdown',
    );
  });

  test('does not call LLM provider when release has no changes', async () => {
    const result = await buildChangelogLlmOutput(
      buildBaseParams({
        hasProviderKey: true,
        failOnLlmError: true,
        commitList: [],
        releaseBody: '',
      }),
    );

    expect(result.aiUsed).toBe(false);
    expect(result.outcome?.kind).toBe('no-changes');
  });

  test('filters maintainer-only categories for user audience', async () => {
    const classifyChanges = jest.fn(async () => ({
      assignments: {
        'release-note:0': 'Added',
        'release-note:1': SECTION_CHORE,
      },
      diagnostics: [],
    }));

    const result = await buildChangelogLlmOutput(
      buildBaseParams({
        releaseBody: [
          "## What's Changed",
          '- Add export support',
          '- Update internal tooling',
        ].join('\n'),
        provider: { ...mockProvider, classifyChanges },
        hasProviderKey: true,
        audience: 'user',
      }),
    );

    expect(classifyChanges).toHaveBeenCalledWith(
      [
        { id: 'release-note:0', title: 'Add export support' },
        { id: 'release-note:1', title: 'Update internal tooling' },
      ],
      { throwOnError: true },
    );

    expect(result.llm.new_section_markdown).toContain('- Add export support');
    expect(result.llm.new_section_markdown).not.toContain(
      'Update internal tooling',
    );
  });

  test('keeps maintainer-only categories with the default audience', async () => {
    const classifyChanges = jest.fn(async () => ({
      assignments: {
        'release-note:0': 'Added',
        'release-note:1': SECTION_CHORE,
      },
      diagnostics: [],
    }));

    const result = await buildChangelogLlmOutput(
      buildBaseParams({
        releaseBody: [
          "## What's Changed",
          '- Add export support',
          '- Update internal tooling',
        ].join('\n'),
        provider: { ...mockProvider, classifyChanges },
        hasProviderKey: true,
      }),
    );

    expect(result.llm.new_section_markdown).toContain('- Add export support');
    expect(result.llm.new_section_markdown).toContain(
      'Update internal tooling',
    );
  });
  test.each([true, false])(
    'applies user audience filtering with provider available=%s',
    async (hasProviderKey) => {
      const generate = jest.fn(async () => ({
        changes: {
          'commit:abcdef1': { title: 'add export support' },
          'commit:abcdef2': { title: 'update internal tooling' },
        },
      }));

      const result = await buildChangelogLlmOutput(
        buildBaseParams({
          audience: 'user',
          hasProviderKey,
          provider: { ...mockProvider, generate },
          commitList: [
            { sha: 'abcdef1', subject: 'feat: add export support' },
            { sha: 'abcdef2', subject: 'chore: update internal tooling' },
          ],
        }),
      );

      expect(generate).toHaveBeenCalledTimes(hasProviderKey ? 1 : 0);
      expect(result.aiUsed).toBe(hasProviderKey);

      expect(result.draft?.assignments).toEqual({
        'commit:abcdef1': 'Added',
      });

      expect(result.draft?.excludedChanges).toContainEqual(
        expect.objectContaining({
          change: expect.objectContaining({
            id: 'commit:abcdef2',
          }),
          reason: 'filtered',
          detail: 'audience:user',
        }),
      );

      expect(result.llm.new_section_markdown).toContain('add export support');
      expect(result.llm.new_section_markdown).not.toContain(
        'update internal tooling',
      );
    },
  );

  test('returns no-changes when all changes are filtered for user audience', async () => {
    const result = await buildChangelogLlmOutput(
      buildBaseParams({
        audience: 'user',
        noAi: true,
        commitList: [
          { sha: 'abcdef1', subject: 'chore: update internal tooling' },
        ],
      }),
    );

    expect(result.outcome?.kind).toBe('no-changes');
    expect(result.llm.new_section_markdown).not.toContain(
      'update internal tooling',
    );
  });

  test('preserves additional release-note sections when all categorized changes are filtered', async () => {
    const result = await buildChangelogLlmOutput(
      buildBaseParams({
        audience: 'user',
        releaseBody: [
          "## What's Changed",
          '- Update internal tooling',
          '',
          '## Migration Notes',
          'Existing configuration remains compatible.',
        ].join('\n'),
        provider: {
          ...mockProvider,
          classifyChanges: jest.fn(async () => ({
            assignments: {
              'release-note:0': SECTION_CHORE,
            },
            diagnostics: [],
          })),
        },
        hasProviderKey: true,
      }),
    );

    expect(result.llm.new_section_markdown).toContain('Migration Notes');
    expect(result.llm.new_section_markdown).toContain(
      'Existing configuration remains compatible.',
    );
    expect(result.llm.new_section_markdown).not.toContain(
      'Update internal tooling',
    );
  });
});

describe('llm-output with a failing provider transport', () => {
  const failingRun = (overrides = {}) =>
    buildChangelogLlmOutput(
      buildBaseParams({
        commitList: [{ sha: 'abcdef1', subject: 'feat: add feature' }],
        provider: new OpenAIProvider({ apiKey: 'test-key', model: 'gpt-4o' }),
        hasProviderKey: true,
        ...overrides,
      }),
    );

  afterEach(() => {
    jest.restoreAllMocks();
  });

  test('bounded provider retries end in the deterministic fallback', async () => {
    // Zero jitter keeps the backoff waits instant.
    jest.spyOn(Math, 'random').mockReturnValue(0);
    const fetchMock = jest
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async () => new Response('', { status: 503 }));

    const result = await failingRun();

    // Two generation attempts (full, then truncated input), each with one
    // HTTP retry: four requests in total, never more.
    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(result.aiUsed).toBe(false);
    expect(result.fallbackReasons).toEqual(
      expect.arrayContaining([expect.stringContaining('HTTP 503')]),
    );
    expect(result.llm.pr_body).toContain('Generated without LLM');
  });

  test('strict mode fails after the bounded retries', async () => {
    jest.spyOn(Math, 'random').mockReturnValue(0);
    const fetchMock = jest
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async () => new Response('', { status: 503 }));

    await expect(failingRun({ failOnLlmError: true })).rejects.toBeInstanceOf(
      LlmError,
    );
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  test('both generation attempts share one 130s budget', async () => {
    jest.useFakeTimers();
    try {
      // Every request is rate limited, then its retry stalls until aborted.
      let calls = 0;
      jest.spyOn(globalThis, 'fetch').mockImplementation((_url, init) => {
        calls += 1;
        if (calls % 2 === 1) {
          return Promise.resolve(
            new Response('', { status: 429, headers: { 'Retry-After': '10' } }),
          );
        }
        return new Promise<never>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () =>
            reject(new DOMException('aborted', 'AbortError')),
          );
        });
      });

      let result: Awaited<ReturnType<typeof failingRun>> | undefined;
      const run = failingRun().then((value) => (result = value));

      // Without a shared budget the truncated attempt would run until 140s.
      await jest.advanceTimersByTimeAsync(129_999);
      expect(result).toBeUndefined();
      await jest.advanceTimersByTimeAsync(1);
      await run;
      expect(calls).toBe(4);
      expect(result?.aiUsed).toBe(false);
      expect(result?.llm.pr_body).toContain('Generated without LLM');
    } finally {
      jest.useRealTimers();
    }
  });
});
