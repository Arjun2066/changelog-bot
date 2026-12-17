import { describe, expect, test } from '@jest/globals';
import {
  SECTION_ADDED,
  SECTION_BREAKING_CHANGES,
  SECTION_CHANGED,
  SECTION_CHORE,
  SECTION_DOCS,
} from '@/constants/changelog.js';
import type { BuildChangelogLlmOutputParams } from '@/types/changelog-output.js';
import type { CommitLite } from '@/types/commit.js';
import { buildChangelogLlmOutput } from '@/utils/llm-output.js';
import { buildReleaseDraft } from '@/utils/release-draft.js';
import { createMockProvider } from '../fixtures/changelog-run.js';

// Shaped like effessdev/reptclip v2.0.2...v2.0.3 (#419).
const SHOW_OUTPUT_SHA = 'cc77c1b38d7e3e936842e996a1e3e4585aa300f8';
const NO_FILES_SHA = 'cefba8f1a2ed4576f35b002a694ef09f0ff1c035';
const VERSION_SHA = 'ceeab9754d8a13f2710b517883db88659a62dd89';

const RELEASE_COMMITS: CommitLite[] = [
  { sha: VERSION_SHA, subject: 'update package version to v2.0.3' },
  { sha: NO_FILES_SHA, subject: 'show no files attatched instead of blank' },
  { sha: SHOW_OUTPUT_SHA, subject: 'show where output was written to' },
];

const RELEASE_FILES: Record<string, string[]> = {
  [VERSION_SHA]: ['package-lock.json', 'package.json'],
  [NO_FILES_SHA]: [
    'README.md',
    'src/core/markdownBuilder.ts',
    'src/test/markdownBuilder.test.ts',
    'webview-ui/main.js',
  ],
  [SHOW_OUTPUT_SHA]: [
    'src/core/types.ts',
    'src/panel/ReptclipViewProvider.ts',
    'src/test/panel.test.ts',
    'webview-ui/main.js',
  ],
};

function draftFor(
  commitList: CommitLite[],
  changedFilesBySha?: Record<string, string[]>,
) {
  return buildReleaseDraft({
    version: '2.0.3',
    date: '2026-12-16',
    commitList,
    owner: 'octo',
    repo: 'demo',
    changedFilesBySha,
  });
}

function commit(index: number, subject: string): CommitLite {
  return { sha: `${index}`.repeat(40).slice(0, 40), subject };
}

describe('buildReleaseDraft with changed paths', () => {
  test('moves no-signal commits that changed product paths to Changed', () => {
    const draft = draftFor(RELEASE_COMMITS, RELEASE_FILES);

    expect(draft.assignments).toEqual({
      [`commit:${VERSION_SHA}`]: SECTION_CHORE,
      [`commit:${NO_FILES_SHA}`]: SECTION_CHANGED,
      [`commit:${SHOW_OUTPUT_SHA}`]: SECTION_CHANGED,
    });
  });

  test('keeps every fallback in Chore without changed paths', () => {
    const draft = draftFor(RELEASE_COMMITS);

    expect(Object.values(draft.assignments)).toEqual([
      SECTION_CHORE,
      SECTION_CHORE,
      SECTION_CHORE,
    ]);
  });

  test.each([
    ['docs', ['README.md', 'docs/usage.md']],
    ['tests', ['src/test/panel.test.ts', 'tests/fixtures/a.json']],
    ['CI settings', ['.github/workflows/ci.yml']],
    ['lockfiles and manifests', ['package.json', 'pnpm-lock.yaml']],
    ['tool config files', ['tsconfig.json', 'eslint.config.js']],
    ['no paths (a merge)', []],
  ])('keeps Chore for a commit that only changed %s', (_label, paths) => {
    const only = commit(1, 'show where output was written to');
    const draft = draftFor([only], { [only.sha]: paths });

    expect(draft.assignments[`commit:${only.sha}`]).toBe(SECTION_CHORE);
  });

  test.each([
    ['a Dockerfile', ['Dockerfile']],
    ['a bundler config', ['vite.config.ts']],
    [
      'a tool config file next to source',
      ['tsconfig.json', 'src/panel/view.ts'],
    ],
  ])('moves a commit that changed %s to Changed', (_label, paths) => {
    const only = commit(1, 'show where output was written to');
    const draft = draftFor([only], { [only.sha]: paths });

    expect(draft.assignments[`commit:${only.sha}`]).toBe(SECTION_CHANGED);
  });

  test('keeps Chore when the commit is missing from the changed paths', () => {
    const only = commit(1, 'show where output was written to');
    const draft = draftFor([only], {
      [commit(2, 'other').sha]: ['src/a.ts'],
    });

    expect(draft.assignments[`commit:${only.sha}`]).toBe(SECTION_CHORE);
  });

  test.each([
    ['update dependencies', SECTION_CHORE],
    ['Release 2.0.3', SECTION_CHORE],
    ['chore: tidy the panel', SECTION_CHORE],
    ['update README', SECTION_DOCS],
    ['feat: show output path', SECTION_ADDED],
  ])('keeps the title signal for "%s"', (subject, expected) => {
    const only = commit(1, subject);
    const draft = draftFor([only], { [only.sha]: ['src/panel/view.ts'] });

    expect(draft.assignments[`commit:${only.sha}`]).toBe(expected);
  });

  test('keeps a breaking commit in Breaking Changes', () => {
    const only: CommitLite = {
      ...commit(1, 'show where output was written to'),
      breaking: true,
    };
    const draft = draftFor([only], { [only.sha]: ['src/panel/view.ts'] });

    expect(draft.assignments[`commit:${only.sha}`]).toBe(
      SECTION_BREAKING_CHANGES,
    );
  });

  test('leaves pull request items alone', () => {
    const only = commit(1, 'show where output was written to');
    const draft = buildReleaseDraft({
      version: '2.0.3',
      date: '2026-12-16',
      commitList: [only],
      pullRequestsBySha: {
        [only.sha]: [
          {
            number: 7,
            title: 'show where output was written to',
            author: 'octo',
            url: 'https://github.com/octo/demo/pull/7',
          },
        ],
      },
      owner: 'octo',
      repo: 'demo',
      changedFilesBySha: { [only.sha]: ['src/panel/view.ts'] },
    });

    expect(draft.assignments).toEqual({ 'pr:7': SECTION_CHORE });
  });
});

describe('changelog output with changed paths', () => {
  function outputParams(
    overrides: Partial<BuildChangelogLlmOutputParams>,
  ): BuildChangelogLlmOutputParams {
    return {
      owner: 'octo',
      repo: 'demo',
      version: '2.0.3',
      date: '2026-12-16',
      releaseRef: 'v2.0.3',
      prevRef: 'v2.0.2',
      releaseBody: '',
      language: 'en',
      existingChangelog: '',
      commitList: RELEASE_COMMITS,
      changedFilesBySha: RELEASE_FILES,
      prs: '',
      prMapBySha: {},
      titleToPr: {},
      provider: createMockProvider(),
      providerConfig: { model: 'mock-openai' },
      hasProviderKey: false,
      githubApiBase: 'https://api.github.com',
      noAi: true,
      requireProvider: false,
      failOnLlmError: false,
      audience: 'user',
      ...overrides,
    };
  }

  test('keeps the product commits for the user audience', async () => {
    const result = await buildChangelogLlmOutput(outputParams({}));

    expect(result.llm.new_section_markdown).toContain('### Changed');
    expect(result.llm.new_section_markdown).toContain(
      'show where output was written to',
    );
    expect(result.llm.new_section_markdown).toContain(
      'show no files attatched instead of blank',
    );
    expect(result.llm.new_section_markdown).not.toContain(
      'update package version',
    );
  });

  test('leaves a commit that only changed tool config out of the user audience', async () => {
    // reptclip 0fb2b3f "fix tests": tsconfig.json is the only file it changed
    // outside tests and package files.
    const toolConfig = commit(4, 'fix tests');
    const result = await buildChangelogLlmOutput(
      outputParams({
        commitList: [...RELEASE_COMMITS, toolConfig],
        changedFilesBySha: {
          ...RELEASE_FILES,
          [toolConfig.sha]: [
            'package-lock.json',
            'package.json',
            'src/core/markdownBuilder.test.ts',
            'tsconfig.json',
          ],
        },
      }),
    );

    expect(result.llm.new_section_markdown).toContain(
      'show where output was written to',
    );
    expect(result.llm.new_section_markdown).not.toContain('fix tests');
  });

  test('moves a direct commit next to pull requests the same way', async () => {
    const result = await buildChangelogLlmOutput(
      outputParams({
        audience: 'all',
        pullRequestsBySha: {
          [VERSION_SHA]: [
            {
              number: 9,
              title: 'chore: release 2.0.3',
              author: 'octo',
              url: 'https://github.com/octo/demo/pull/9',
            },
          ],
        },
      }),
    );

    expect(result.draft?.assignments).toEqual({
      'pr:9': SECTION_CHORE,
      [`commit:${NO_FILES_SHA}`]: SECTION_CHANGED,
      [`commit:${SHOW_OUTPUT_SHA}`]: SECTION_CHANGED,
    });
  });
});
