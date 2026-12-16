import { execFileSync } from 'node:child_process';
import { HEAD_REF } from '@/constants/git.js';
import { GitError } from '@/lib/errors.js';
import { isError } from '@/utils/is.js';
import type { CommitLite } from '@/types/commit.js';
import { hasConventionalBreakingDeclaration } from '@/utils/conventional.js';
import { pickPreviousReleaseTag, versionFromRef } from '@/utils/version.js';

/**
 * Pattern that whitelists simple tag or branch names (alphanumeric plus ._-).
 */
const SAFE_REF_PATTERN = /^[A-Za-z0-9._-]+$/;
/**
 * Pattern that whitelists Git shas (7-40 hex characters).
 */
const SAFE_SHA_PATTERN = /^[0-9a-f]{7,40}$/i;

/**
 * Ensure a Git ref or tag does not contain characters that could be used to
 * escape argument boundaries when invoking Git.
 * @param value Git ref/tag supplied by a user or CLI flag.
 * @param label Descriptive label for the thrown error.
 */
function assertSafeGitRef(value: string, label: string): void {
  if (!SAFE_REF_PATTERN.test(value) && !SAFE_SHA_PATTERN.test(value)) {
    throw new GitError(
      `Invalid ${label}: "${value}" contains unsupported characters.`,
    );
  }
}

/**
 * Ensure a filesystem path is safe for passing to Git CLI arguments.
 * @param value Path supplied by a user or CLI flag.
 * @param label Descriptive label for the thrown error.
 */
function assertSafePath(value: string, label: string): void {
  if (value.includes('\0')) {
    throw new GitError(`Invalid ${label}: null byte is not allowed.`);
  }
}

/**
 * Run a Git command synchronously and return stdout as UTF-8.
 * @param args Git CLI arguments; command is executed without a shell.
 * @param cwd Optional working directory.
 * @returns Trimmed stdout string.
 */
export function run(args: readonly string[], cwd?: string): string {
  try {
    return execFileSync('git', args, { encoding: 'utf8', cwd }).trim();
  } catch (error) {
    const message = isError(error) ? error.message : String(error);
    throw new GitError(`Git command failed: git ${args.join(' ')}. ${message}`);
  }
}
/**
 * Run a command and return null on failure instead of throwing.
 * @param args Git CLI arguments; command is executed without a shell.
 * @param cwd Optional working directory.
 * @returns Trimmed stdout string or null on error.
 */
export function tryRun(args: readonly string[], cwd?: string): string | null {
  try {
    return run(args, cwd);
  } catch {
    return null;
  }
}

/** Remote names and one remote's fetch URLs, read from local configuration. */
export type GitRemoteSnapshot = {
  /** Configured remote names, as `git remote` lists them. */
  remoteNames: string[];
  /** Fetch URLs of the requested remote; empty when it is not configured. */
  urls: string[];
};

function splitOutputLines(output: string): string[] {
  return output
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
}

/**
 * Read a repository's remote names and the fetch URLs of one remote.
 * WHY: `git remote` and `git remote get-url` read local configuration only
 * (with `url.<base>.insteadOf` applied), so this never contacts a remote,
 * prompts for credentials, or changes Git configuration.
 * @param remoteName Remote whose URLs to read, such as `origin`.
 * @param cwd Repository directory.
 * @returns Remote names and URLs, or null when Git cannot read a repository at `cwd`.
 */
export function tryReadRemote(
  remoteName: string,
  cwd: string,
): GitRemoteSnapshot | null {
  assertSafeGitRef(remoteName, 'remote name');
  const remoteList = tryRun(['remote'], cwd);
  if (remoteList === null) return null;
  const remoteNames = splitOutputLines(remoteList);
  if (!remoteNames.includes(remoteName)) return { remoteNames, urls: [] };
  const urlList = tryRun(['remote', 'get-url', '--all', remoteName], cwd);
  return {
    remoteNames,
    urls: urlList === null ? [] : splitOutputLines(urlList),
  };
}

/** Detect the latest tag, or null when none. */
export function tryDetectLatestTag(cwd?: string): string | null {
  return tryRun(['describe', '--tags', '--abbrev=0'], cwd);
}

/**
 * Read the currently checked-out branch name.
 * @param cwd Optional repository working directory.
 * @returns Branch name, or null for detached HEAD and lookup failures.
 */
export function currentBranch(cwd?: string): string | null {
  return tryRun(['branch', '--show-current'], cwd) || null;
}

/**
 * Match a branch head SHA to a GitHub pull ref listing.
 * @param pullRefsOutput Output from listing GitHub pull head refs on the remote.
 * @param headSha Remote branch head commit SHA.
 * @returns Matching pull request number, or null when no pull ref matches.
 */
export function findPullRequestNumberByHeadSha(
  pullRefsOutput: string,
  headSha: string,
): number | null {
  for (const line of pullRefsOutput.split('\n')) {
    const [candidateSha, reference] = line.trim().split(/\s+/);
    if (candidateSha !== headSha) continue;
    const match = /^refs\/pull\/(?<prNumber>\d+)\/head$/.exec(reference ?? '');
    if (!match?.groups?.prNumber) continue;
    return Number.parseInt(match.groups.prNumber, 10);
  }
  return null;
}

/**
 * Resolve the current branch's GitHub PR number without using the REST API.
 * WHY: Anonymous API quotas are small; pull refs remain available through the
 * existing git remote and provide a deterministic fallback for public repos.
 * @param branch Current local branch name.
 * @param cwd Optional repository working directory.
 * @returns Pull request number, or null when the remote refs cannot identify it.
 */
export function tryFindPullRequestNumberForBranch(
  branch: string,
  cwd?: string,
): number | null {
  const remoteHeadSha = tryRun(
    ['rev-parse', `refs/remotes/origin/${branch}`],
    cwd,
  );
  if (!remoteHeadSha) return null;
  const pullRefsOutput = tryRun(
    ['ls-remote', 'origin', 'refs/pull/*/head'],
    cwd,
  );
  if (!pullRefsOutput) return null;
  return findPullRequestNumberByHeadSha(pullRefsOutput, remoteHeadSha);
}
/**
 * Detect the previous release tag in the history of the given ref.
 * WHY: `git describe` returns the nearest tag of any shape, which can be a
 * floating tag such as `v0`. Only full `X.Y.Z` versions reachable from the
 * commit before the release qualify, and the highest one is used.
 * @param currentTag Ref of the release being generated, e.g. `v0.13.0` or `HEAD`.
 * @param cwd Optional repository working directory.
 * @param releaseVersion Version being released; defaults to the one in
 *   `currentTag`. A stable version skips prerelease tags.
 * @returns Previous release tag, or null when the history has none.
 */
export function tryDetectPrevTag(
  currentTag: string,
  cwd?: string,
  releaseVersion: string = versionFromRef(currentTag),
): string | null {
  assertSafeGitRef(currentTag, 'current tag');
  const tagList = tryRun(['tag', '--merged', `${currentTag}^`], cwd);
  if (!tagList) return null;
  const tags = tagList
    .split('\n')
    .map((tagName) => tagName.trim())
    .filter(Boolean);
  return pickPreviousReleaseTag(tags, releaseVersion);
}

/** Get the first commit SHA in the repository. */
export function firstCommit(cwd?: string): string {
  const list = run(['rev-list', '--max-parents=0', HEAD_REF], cwd).split('\n');
  return list[list.length - 1].trim();
}

/** Git log of merge commits with body: used to infer merged PRs. */
export function gitMergedPRs(from: string, to: string, cwd?: string): string {
  assertSafeGitRef(from, 'from ref');
  assertSafeGitRef(to, 'to ref');
  return run(
    ['log', '--merges', '--pretty=format:%H %b', `${from}..${to}`],
    cwd,
  );
}

/** List commit SHAs contained in a merge commit (parent1..parent2 range). */
export function commitsFromMerge(mergeSha: string, cwd?: string): string[] {
  assertSafeGitRef(mergeSha, 'merge sha');
  return run(['rev-list', `${mergeSha}^1..${mergeSha}^2`], cwd)
    .split('\n')
    .filter(Boolean);
}

/**
 * Parse NUL-delimited git log output into CommitLite records.
 * WHY: Uses NUL-delimited fields (`-z` and `--format=%H%x00%s%x00%b`) to eliminate
 * delimiter collision. Rejects incomplete record structures and invalid commit SHAs
 * to prevent silent production of incomplete changelogs.
 * @param logOutput Raw output from git log.
 * @returns Array of validated CommitLite objects.
 */
export function parseCommitsFromLog(logOutput: string): CommitLite[] {
  if (!logOutput) {
    return [];
  }

  const fields = logOutput.split('\0');
  if (fields.length > 0 && fields[fields.length - 1] === '') {
    fields.pop();
  }

  if (fields.length % 3 !== 0) {
    throw new Error(
      `Failed to parse Git log output: incomplete record structure (received ${fields.length} fields, expected triplets)`,
    );
  }

  const commits: CommitLite[] = [];

  for (let index = 0; index < fields.length; index += 3) {
    const rawSha = fields[index]?.trim() ?? '';
    const subject = fields[index + 1]?.trim() ?? '';
    const body = fields[index + 2] ?? '';

    // Validate that the first field in the triplet is a valid Git commit SHA
    if (!SAFE_SHA_PATTERN.test(rawSha)) {
      throw new Error(
        `Failed to parse Git log output: invalid commit SHA "${rawSha}" at record ${index / 3}`,
      );
    }

    const isBreaking = hasConventionalBreakingDeclaration(subject, body);
    commits.push({
      sha: rawSha,
      subject,
      ...(isBreaking ? { breaking: true } : {}),
    });
  }

  return commits;
}

/**
 * Enumerate commits in a range with full SHA, subject, and breaking change signal.
 * WHY: Uses NUL-delimited fields (`-z` and `--format=%H%x00%s%x00%b`) to eliminate
 * delimiter collision even when commit messages contain arbitrary control characters.
 * Raw commit bodies are parsed for breaking change metadata and immediately discarded.
 * @param prev Previous git ref.
 * @param next Target git ref.
 * @param repoPath Optional repository path.
 * @returns Array of validated `CommitLite` objects.
 */
export function commitsInRange(
  prev: string,
  next: string,
  repoPath = '.',
): CommitLite[] {
  assertSafeGitRef(prev, 'previous ref');
  assertSafeGitRef(next, 'next ref');
  assertSafePath(repoPath, 'repository path');

  const logOutput = run([
    '-C',
    repoPath,
    'log',
    '-z',
    `${prev}..${next}`,
    '--format=%H%x00%s%x00%b',
  ]);

  return parseCommitsFromLog(logOutput);
}

/**
 * Parse `git log -z --name-only --format=%x00%H` output into changed paths.
 * WHY: Each commit starts with an empty field (the `%x00` in the format) and
 * then its SHA. Git never prints an empty path, so that empty field marks the
 * next commit whatever the paths contain. Git puts a newline before the first
 * path of a commit, and a commit without paths (a merge) has none.
 * @param logOutput Raw output from git log.
 * @returns Changed paths keyed by commit SHA, or null when the output has another shape.
 */
export function parseChangedFilesFromLog(
  logOutput: string,
): Record<string, string[]> | null {
  const filesBySha: Record<string, string[]> = {};
  const fields = logOutput.split('\0');
  let files: string[] | undefined;

  for (let index = 0; index < fields.length; index += 1) {
    const field = fields[index];
    if (field === '') {
      const sha = fields[index + 1];
      if (sha === undefined) break;
      if (!SAFE_SHA_PATTERN.test(sha)) return null;
      files = [];
      filesBySha[sha] = files;
      index += 1;
      continue;
    }
    if (!files) return null;
    files.push(files.length === 0 ? field.replace(/^\n/, '') : field);
  }

  return filesBySha;
}

/**
 * List the paths each commit in a range changed.
 * WHY: Issue #419 uses changed paths only for commits whose titles give no
 * category signal. Reading them with one separate `git log` over the same
 * range leaves `commitsInRange` and its records unchanged.
 * @param prev Previous git ref.
 * @param next Target git ref.
 * @param repoPath Optional repository path.
 * @returns Changed paths keyed by full commit SHA; empty when Git cannot list them.
 */
export function changedFilesInRange(
  prev: string,
  next: string,
  repoPath = '.',
): Record<string, string[]> {
  assertSafeGitRef(prev, 'previous ref');
  assertSafeGitRef(next, 'next ref');
  assertSafePath(repoPath, 'repository path');

  const logOutput = tryRun([
    '-C',
    repoPath,
    'log',
    '-z',
    '--name-only',
    '--no-renames',
    '--format=%x00%H',
    `${prev}..${next}`,
  ]);
  if (logOutput === null) return {};
  return parseChangedFilesFromLog(logOutput) ?? {};
}

/**
 * Get the commit date (YYYY-MM-DD) for a given ref/tag.
 * WHY: Use the release/tag commit date for the changelog entry instead of the generation time.
 * @param ref Git ref or tag (e.g., a tag like "v1.2.3" or a SHA).
 * @param cwd Optional working directory for the git command.
 * @returns Date string in YYYY-MM-DD format, or null when unavailable.
 */
export function dateForRef(ref: string, cwd?: string): string | null {
  assertSafeGitRef(ref, 'ref');
  // %cs is the committer date in YYYY-MM-DD; --date=short ensures format for older git versions
  return tryRun(['show', '-s', '--date=short', '--format=%cs', ref], cwd);
}
