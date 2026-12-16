import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from '@jest/globals';
import { loadAppConfig } from '@/lib/app-config.js';
import {
  executeChangelogRun,
  type ChangelogRunDependencies,
} from '@/lib/changelog-run.js';
import { parseCliArgs } from '@/lib/cli-args.js';
import { createMetadataDiagnostics } from '@/utils/metadata-diagnostics.js';

function executeGit(repositoryPath: string, args: string[]): string {
  return execFileSync('git', args, {
    cwd: repositoryPath,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

function commitFiles(
  repositoryPath: string,
  message: string,
  paths: string[],
): void {
  for (const path of paths) {
    const fullPath = join(repositoryPath, path);
    mkdirSync(dirname(fullPath), { recursive: true });
    writeFileSync(fullPath, `${message}\n`, 'utf8');
  }
  executeGit(repositoryPath, ['add', '--', ...paths]);
  executeGit(repositoryPath, ['commit', '-m', message]);
}

/**
 * Generate a v2.0.3 section with real Git and stubbed GitHub lookups.
 * WHY: The commits follow effessdev/reptclip v2.0.2...v2.0.3 (#419): two UI
 * changes whose titles match no rule, and a version bump.
 */
async function generateSection(
  repositoryPath: string,
  audience: 'all' | 'user',
): Promise<string> {
  const stdout: string[] = [];
  const deps: Partial<ChangelogRunDependencies> = {
    mapCommitsToPrsWithDiagnostics: async () => ({
      pullRequestsBySha: {},
      diagnostics: createMetadataDiagnostics(),
    }),
    fetchReleaseBodyResult: async () => ({ status: 'success', data: '' }),
    fetchPullRequestsForBranchResult: async () => ({
      status: 'success',
      data: [],
    }),
    tryFindPullRequestNumberForBranch: () => null,
    writeStdout: (content) => {
      stdout.push(content);
    },
  };
  const cli = await parseCliArgs(
    [
      'node',
      'changelog-bot',
      '--repo-path',
      repositoryPath,
      '--changelog-path',
      join(repositoryPath, 'CHANGELOG.md'),
      '--release-tag',
      'v2.0.3',
      '--release-name',
      '2.0.3',
      '--audience',
      audience,
      '--output',
      'stdout',
      '--no-ai',
    ],
    { cwd: repositoryPath },
  );
  await executeChangelogRun({
    cli,
    appConfig: loadAppConfig({ REPO_FULL_NAME: 'octo/demo' }),
    log: () => {},
    deps,
  });
  return stdout.join('');
}

describe('changelog run with changed paths (#419)', () => {
  let repositoryPath: string;

  beforeAll(() => {
    repositoryPath = mkdtempSync(join(tmpdir(), 'changelog-bot-paths-'));
    executeGit(repositoryPath, ['init', '--initial-branch=main']);
    executeGit(repositoryPath, ['config', 'user.name', 'Changelog Bot Test']);
    executeGit(repositoryPath, [
      'config',
      'user.email',
      'changelog-bot@example.com',
    ]);
    executeGit(repositoryPath, ['config', 'commit.gpgsign', 'false']);
    commitFiles(repositoryPath, 'chore: initial commit', [
      'CHANGELOG.md',
      'package.json',
      'src/panel/view.ts',
    ]);
    executeGit(repositoryPath, ['tag', 'v2.0.2']);
    commitFiles(repositoryPath, 'show where output was written to', [
      'src/panel/view.ts',
      'src/test/panel.test.ts',
      'webview-ui/main.js',
    ]);
    commitFiles(repositoryPath, 'show no files attatched instead of blank', [
      'README.md',
      'src/core/markdownBuilder.ts',
      'webview-ui/main.js',
    ]);
    commitFiles(repositoryPath, 'update package version to v2.0.3', [
      'package-lock.json',
      'package.json',
    ]);
    executeGit(repositoryPath, ['tag', 'v2.0.3']);
  });

  afterAll(() => {
    rmSync(repositoryPath, { recursive: true, force: true });
  });

  test('keeps the UI commits for --audience user and leaves out the version bump', async () => {
    const section = await generateSection(repositoryPath, 'user');

    expect(section).toContain('### Changed');
    expect(section).toContain('show where output was written to');
    expect(section).toContain('show no files attatched instead of blank');
    expect(section).not.toContain('update package version to v2.0.3');
  });

  test('keeps the version bump in Chore for --audience all', async () => {
    const section = await generateSection(repositoryPath, 'all');
    const chore = section.slice(section.indexOf('### Chore'));

    expect(section.indexOf('### Changed')).toBeGreaterThanOrEqual(0);
    expect(section.indexOf('### Changed')).toBeLessThan(
      section.indexOf('### Chore'),
    );
    expect(chore).toContain('update package version to v2.0.3');
    expect(chore).not.toContain('show where output was written to');
  });
});
