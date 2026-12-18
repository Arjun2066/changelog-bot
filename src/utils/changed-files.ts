// WHY: Issue #419 reads a commit's changed paths only when its title gives no
// category signal. These patterns recognize repository maintenance by
// conventions shared across languages, plus the config files of a few common
// type-check, lint, format and test tools. They never name a language's source
// files or a repository's folders, so any path they do not match counts as a
// product change.

/** Hidden files and folders: CI and tool settings such as `.github/`. */
const HIDDEN_PATH_RE = /(?:^|\/)\./;

/** Documentation folders, prose formats, and plain readme, license or notice files. */
const DOCS_PATH_RE =
  /(?:^|\/)docs?\/|\.(?:md|mdx|markdown|rst|adoc|asciidoc)$|(?:^|\/)(?:readme|changelog|licen[cs]e|copying|notice|authors)(?:\.txt|-[^/.]+)?$/i;

/** Test folders and test file names such as `*.test.ts`, `*_test.go` or `test_*.py`. */
const TEST_PATH_RE =
  /(?:^|\/)(?:__tests__|__mocks__|__snapshots__|tests?|specs?|e2e|testdata)\/|(?:^|\/)test_[^/]*$|[._-](?:test|spec)s?\.[^/]+$/i;

/** Lockfiles such as `yarn.lock`, `package-lock.json`, `pnpm-lock.yaml` or `go.sum`. */
const LOCKFILE_PATH_RE =
  /(?:^|\/)(?:[^/]+[.-]lockb?(?:\.(?:json|ya?ml|toml))?|[^/]+\.lockfile|go\.(?:work\.)?sum|npm-shrinkwrap\.json|package\.resolved)$/i;

/** Package manifests of common package managers and plain version files, where version bumps land. */
const MANIFEST_PATH_RE =
  /(?:^|\/)(?:version(?:\.txt)?|package\.json|deno\.jsonc?|cargo\.toml|go\.mod|pyproject\.toml|setup\.(?:cfg|py)|pipfile|requirements[^/]*\.txt|gemfile|[^/]+\.gemspec|composer\.json|pom\.xml|build\.gradle(?:\.kts)?|gradle\.properties|[^/]+\.csproj|package\.swift|pubspec\.yaml|mix\.exs)$/i;

/**
 * Config files of common type-check, lint, format and test tools, such as
 * `tsconfig.json` or `eslint.config.js`. Build and runtime files such as a
 * `Dockerfile` or a bundler config stay product changes, since they can change
 * what ships.
 */
const TOOL_CONFIG_PATH_RE =
  /(?:^|\/)(?:tsconfig(?:\.[^/]+)?\.json|(?:eslint|prettier|jest|vitest)\.config\.[cm]?[jt]s)$/i;

const MAINTENANCE_PATH_PATTERNS = [
  HIDDEN_PATH_RE,
  DOCS_PATH_RE,
  TEST_PATH_RE,
  LOCKFILE_PATH_RE,
  MANIFEST_PATH_RE,
  TOOL_CONFIG_PATH_RE,
];

/**
 * Check whether a changed path is repository maintenance.
 * @param path Repository-relative path as Git lists it.
 * @returns True for CI and tool settings, docs, tests, lockfiles, package manifests, and common tool config files.
 */
export function isMaintenancePath(path: string): boolean {
  return MAINTENANCE_PATH_PATTERNS.some((pattern) => pattern.test(path));
}

/**
 * Check whether a commit changed any path outside repository maintenance.
 * @param paths Paths the commit changed.
 * @returns True when at least one path is not maintenance.
 */
export function hasNonMaintenancePath(paths: readonly string[]): boolean {
  return paths.some((path) => !isMaintenancePath(path));
}
