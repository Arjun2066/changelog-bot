import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from '@jest/globals';
import { changedFilesInRange, parseChangedFilesFromLog } from '@/lib/git.js';

// A file named like a commit SHA must still read as a path.
const SHA_LIKE_NAME = 'abcdef0123456789abcdef0123456789abcdef01';

function executeGit(repositoryPath: string, args: string[]): string {
  return execFileSync('git', args, {
    cwd: repositoryPath,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

function writeFiles(repositoryPath: string, paths: string[]): void {
  for (const path of paths) {
    const fullPath = join(repositoryPath, path);
    mkdirSync(dirname(fullPath), { recursive: true });
    writeFileSync(fullPath, `${path}\n`, 'utf8');
  }
}

function commitFiles(
  repositoryPath: string,
  message: string,
  paths: string[],
): string {
  writeFiles(repositoryPath, paths);
  executeGit(repositoryPath, ['add', '--', ...paths]);
  executeGit(repositoryPath, ['commit', '-m', message]);
  return executeGit(repositoryPath, ['rev-parse', 'HEAD']);
}

describe('changedFilesInRange', () => {
  let repositoryPath: string;
  let productSha: string;
  let renameSha: string;
  let oddNamesSha: string;
  let branchSha: string;
  let mergeSha: string;

  beforeAll(() => {
    repositoryPath = mkdtempSync(join(tmpdir(), 'changelog-bot-files-'));
    executeGit(repositoryPath, ['init', '--initial-branch=main']);
    executeGit(repositoryPath, ['config', 'user.name', 'Changelog Bot Test']);
    executeGit(repositoryPath, [
      'config',
      'user.email',
      'changelog-bot@example.com',
    ]);
    executeGit(repositoryPath, ['config', 'commit.gpgsign', 'false']);

    commitFiles(repositoryPath, 'chore: initial commit', [
      'README.md',
      'src/old.ts',
    ]);
    executeGit(repositoryPath, ['tag', 'v1.0.0']);

    productSha = commitFiles(repositoryPath, 'show output path', [
      'docs/guide.md',
      'src/view.ts',
    ]);
    executeGit(repositoryPath, ['mv', 'src/old.ts', 'docs/old.md']);
    executeGit(repositoryPath, ['commit', '-m', 'move notes']);
    renameSha = executeGit(repositoryPath, ['rev-parse', 'HEAD']);
    oddNamesSha = commitFiles(repositoryPath, 'add odd names', [
      'src/my view.ts',
      SHA_LIKE_NAME,
    ]);

    executeGit(repositoryPath, ['checkout', '-b', 'feature']);
    branchSha = commitFiles(repositoryPath, 'feature work', ['src/feature.ts']);
    executeGit(repositoryPath, ['checkout', 'main']);
    executeGit(repositoryPath, [
      'merge',
      '--no-ff',
      'feature',
      '-m',
      'Merge branch feature',
    ]);
    mergeSha = executeGit(repositoryPath, ['rev-parse', 'HEAD']);
    executeGit(repositoryPath, ['tag', 'v1.1.0']);
  });

  afterAll(() => {
    rmSync(repositoryPath, { recursive: true, force: true });
  });

  test('lists the paths of every commit in the range', () => {
    expect(changedFilesInRange('v1.0.0', 'v1.1.0', repositoryPath)).toEqual({
      [productSha]: ['docs/guide.md', 'src/view.ts'],
      [renameSha]: ['docs/old.md', 'src/old.ts'],
      [oddNamesSha]: [SHA_LIKE_NAME, 'src/my view.ts'],
      [branchSha]: ['src/feature.ts'],
      [mergeSha]: [],
    });
  });

  test('returns no paths when Git cannot read the range', () => {
    expect(
      changedFilesInRange('v1.0.0', 'missing-tag', repositoryPath),
    ).toEqual({});
  });
});

describe('parseChangedFilesFromLog', () => {
  const sha = 'cc77c1b38d7e3e936842e996a1e3e4585aa300f8';
  const mergeSha = 'ceeab9754d8a13f2710b517883db88659a62dd89';

  test('reads commits with and without paths', () => {
    expect(
      parseChangedFilesFromLog(
        `\0${mergeSha}\0\0${sha}\0\nsrc/a.ts\0docs/b.md\0`,
      ),
    ).toEqual({ [mergeSha]: [], [sha]: ['src/a.ts', 'docs/b.md'] });
  });

  test('reads empty output as no commits', () => {
    expect(parseChangedFilesFromLog('')).toEqual({});
  });

  test.each([
    ['a path before any commit', `src/a.ts\0\0${sha}\0`],
    ['a record without a commit SHA', `\0not-a-sha\0\nsrc/a.ts\0`],
  ])('rejects output with %s', (_label, output) => {
    expect(parseChangedFilesFromLog(output)).toBeNull();
  });
});
