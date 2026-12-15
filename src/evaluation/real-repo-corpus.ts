import fs from 'node:fs';
import path from 'node:path';

import type { RealRepoEvaluationCase } from '@/evaluation/real-repo-evaluation.js';

/** Default directory containing real-repository evaluation fixtures. */
export const DEFAULT_REAL_REPO_EVAL_ROOT = path.join(
  'evaluations',
  'real-repo',
);

/**
 * Resolve the real-repository evaluation root directory.
 * @param rootOverride Optional absolute or cwd-relative root.
 * @returns Absolute path to the evaluation root.
 */
export function resolveRealRepoEvalRoot(rootOverride?: string): string {
  const configured =
    rootOverride ??
    process.env.REAL_REPO_EVAL_ROOT ??
    DEFAULT_REAL_REPO_EVAL_ROOT;
  return path.resolve(configured);
}

/**
 * Load every JSON evaluation case under `cases/`.
 * @param rootOverride Optional evaluation root override.
 * @returns Parsed evaluation cases sorted by id.
 */
export function loadRealRepoEvaluationCases(
  rootOverride?: string,
): RealRepoEvaluationCase[] {
  const root = resolveRealRepoEvalRoot(rootOverride);
  const casesDirectory = path.join(root, 'cases');
  if (!fs.existsSync(casesDirectory)) {
    throw new Error(
      `Real-repo evaluation cases directory missing: ${casesDirectory}`,
    );
  }

  const caseFiles = fs
    .readdirSync(casesDirectory)
    .filter((fileName) => fileName.endsWith('.json'))
    .sort();

  return caseFiles.map((fileName) => {
    const filePath = path.join(casesDirectory, fileName);
    try {
      const raw = fs.readFileSync(filePath, 'utf8');
      return JSON.parse(raw) as RealRepoEvaluationCase;
    } catch (error) {
      throw new Error(`Failed to load real-repo evaluation case: ${filePath}`, {
        cause: error,
      });
    }
  });
}

/**
 * Read a pinned release-body fixture relative to the evaluation root.
 * @param relativePath Path relative to evaluations/real-repo.
 * @param rootOverride Optional evaluation root override.
 * @returns Release body Markdown text.
 */
export function readPinnedReleaseBody(
  relativePath: string,
  rootOverride?: string,
): string {
  const root = resolveRealRepoEvalRoot(rootOverride);
  const filePath = path.resolve(root, relativePath);
  if (!filePath.startsWith(root + path.sep) && filePath !== root) {
    throw new Error(
      `Release body path escapes evaluation root: ${relativePath}`,
    );
  }
  return fs.readFileSync(filePath, 'utf8');
}
