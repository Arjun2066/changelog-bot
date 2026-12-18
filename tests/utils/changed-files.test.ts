import { describe, expect, test } from '@jest/globals';
import {
  SECTION_CHANGED,
  SECTION_CHORE,
  SECTION_FIXED,
} from '@/constants/changelog.js';
import type { CategoryAssignments } from '@/types/changelog.js';
import type { ReleaseChange } from '@/types/release.js';
import {
  hasNonMaintenancePath,
  isMaintenancePath,
} from '@/utils/changed-files.js';
import { applyChangedFilesFallback } from '@/utils/deterministic-classification.js';

describe('isMaintenancePath', () => {
  test.each([
    // CI and tool settings
    '.github/workflows/ci.yml',
    '.gitlab-ci.yml',
    '.gitignore',
    '.vscodeignore',
    '.husky/pre-commit',
    'packages/core/.eslintrc.json',
    // Docs
    'README.md',
    'packages/core/CHANGELOG.md',
    'docs/guide.html',
    'doc/usage.txt',
    'guide.rst',
    'notes.adoc',
    'LICENSE',
    'LICENSE-MIT',
    'COPYING',
    // Tests
    'tests/view.test.ts',
    'test/helpers.js',
    'src/__tests__/view.ts',
    'src/view.test.ts',
    'src/view.spec.tsx',
    'pkg/archive/zip_test.go',
    'spec/models/user_spec.rb',
    'tests/test_cli.py',
    'test_cli.py',
    'src/components/__snapshots__/view.snap',
    'e2e/login.ts',
    'internal/testdata/input.json',
    // Lockfiles
    'package-lock.json',
    'pnpm-lock.yaml',
    'yarn.lock',
    'bun.lockb',
    'Cargo.lock',
    'poetry.lock',
    'go.sum',
    'npm-shrinkwrap.json',
    'gradle.lockfile',
    'Package.resolved',
    // Package manifests and version files
    'VERSION',
    'version.txt',
    'package.json',
    'packages/core/package.json',
    'Cargo.toml',
    'go.mod',
    'pyproject.toml',
    'setup.py',
    'requirements-dev.txt',
    'Gemfile',
    'tool.gemspec',
    'composer.json',
    'pom.xml',
    'build.gradle.kts',
    'App.csproj',
    'pubspec.yaml',
    'mix.exs',
    // Config files of common type-check, lint, format and test tools
    'tsconfig.json',
    'tsconfig.build.json',
    'packages/core/tsconfig.json',
    'eslint.config.js',
    'eslint.config.ts',
    'prettier.config.mjs',
    'jest.config.cjs',
    'vitest.config.mts',
  ])('%s is maintenance', (path) => {
    expect(isMaintenancePath(path)).toBe(true);
  });

  test.each([
    'src/panel/ReptclipViewProvider.ts',
    'webview-ui/main.js',
    'src/core/markdownBuilder.ts',
    'cmd/tool/main.go',
    'lib/tool/app.rb',
    'app/models/user.py',
    'src/lib.rs',
    // Names that only resemble maintenance files
    'src/lib/changelog.ts',
    'src/license.ts',
    'src/file-lock.ts',
    'src/clock.ts',
    'src/latest.ts',
    'src/contest.go',
    'src/spec.ts',
    'src/package-utils.ts',
    'src/docs-link.ts',
    'src/version.ts',
    // Build and runtime files stay product changes
    'Dockerfile',
    'Makefile',
    'vite.config.ts',
    'webpack.config.js',
    'babel.config.js',
    // Names that only resemble tool config files
    'src/tsconfig.ts',
    'src/eslint-rules.ts',
    'src/jest-config.ts',
  ])('%s is not maintenance', (path) => {
    expect(isMaintenancePath(path)).toBe(false);
  });
});

describe('hasNonMaintenancePath', () => {
  test('is false for no paths and for maintenance-only paths', () => {
    expect(hasNonMaintenancePath([])).toBe(false);
    expect(
      hasNonMaintenancePath(['package.json', 'package-lock.json', 'README.md']),
    ).toBe(false);
  });

  test('is true when any path is outside maintenance', () => {
    expect(
      hasNonMaintenancePath(['README.md', 'src/core/markdownBuilder.ts']),
    ).toBe(true);
  });
});

describe('applyChangedFilesFallback', () => {
  const sha = 'cc77c1b38d7e3e936842e996a1e3e4585aa300f8';
  const productPaths = { [sha]: ['src/panel/view.ts'] };

  function commitChange(title: string): ReleaseChange {
    return {
      id: `commit:${sha}`,
      origin: { kind: 'commit', sha },
      title,
      rawTitle: title,
    };
  }

  test('moves a no-signal commit from Chore to Changed', () => {
    const change = commitChange('show where output was written to');
    const assignments: CategoryAssignments = { [change.id]: SECTION_CHORE };

    expect(
      applyChangedFilesFallback([change], assignments, productPaths),
    ).toEqual({ [change.id]: SECTION_CHANGED });
  });

  test('keeps a category other than the Chore fallback', () => {
    const change = commitChange('show where output was written to');
    const assignments: CategoryAssignments = { [change.id]: SECTION_FIXED };

    expect(
      applyChangedFilesFallback([change], assignments, productPaths),
    ).toEqual({ [change.id]: SECTION_FIXED });
  });

  test('keeps Chore when a title signal decided it', () => {
    const change = commitChange('update dependencies');
    const assignments: CategoryAssignments = { [change.id]: SECTION_CHORE };

    expect(
      applyChangedFilesFallback([change], assignments, productPaths),
    ).toEqual({ [change.id]: SECTION_CHORE });
  });

  test('reads the signal from the normalized classification title too', () => {
    const change = commitChange('show where output was written to');
    const assignments: CategoryAssignments = { [change.id]: SECTION_CHORE };

    expect(
      applyChangedFilesFallback([change], assignments, productPaths, [
        { id: change.id, title: 'update dependencies' },
      ]),
    ).toEqual({ [change.id]: SECTION_CHORE });
  });

  test('leaves pull request sub-changes alone', () => {
    const change: ReleaseChange = {
      id: 'pr:12:c0',
      origin: {
        kind: 'pull-request-subchange',
        number: 12,
        subIndex: 0,
        commitSha: sha,
      },
      title: 'show where output was written to',
      rawTitle: 'show where output was written to',
      pr: 12,
    };
    const assignments: CategoryAssignments = { [change.id]: SECTION_CHORE };

    expect(
      applyChangedFilesFallback([change], assignments, productPaths),
    ).toEqual({ [change.id]: SECTION_CHORE });
  });

  test('changes nothing without changed paths', () => {
    const change = commitChange('show where output was written to');
    const assignments: CategoryAssignments = { [change.id]: SECTION_CHORE };

    expect(applyChangedFilesFallback([change], assignments)).toEqual({
      [change.id]: SECTION_CHORE,
    });
  });
});
