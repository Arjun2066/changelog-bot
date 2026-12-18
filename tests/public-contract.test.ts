import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { describe, expect, test } from '@jest/globals';
import { parseCliArgs } from '@/lib/cli-args.js';
import type { CliOptions } from '@/schema/cli.js';
import { unsafeDiagnostic } from './fixtures/http-diagnostics.js';

const REPO_ROOT = process.cwd();
const README_CONTRACT_HEADING =
  '### Public contract: CLI, Action, reusable workflow, and config';

type ContractRow = {
  /** Human-readable table purpose from README. */
  purpose: string;
  /** CLI flags listed in the public contract table. */
  cliFlags: string[];
  /** Composite action input listed in the public contract table. */
  actionInput?: string;
  /** Reusable workflow input listed in the public contract table. */
  workflowInput?: string;
  /** Config key listed in the public contract table. */
  configKey?: string;
};

function readRepoFile(relativePath: string): string {
  return readFileSync(join(REPO_ROOT, relativePath), 'utf8').replace(
    /\r\n/g,
    '\n',
  );
}

function uniqueSorted(values: string[]): string[] {
  return [...new Set(values)].sort();
}

function extractCodeSpans(markdownCell: string): string[] {
  return [...markdownCell.matchAll(/`([^`]+)`/g)].map(
    (codeSpanMatch) => codeSpanMatch[1],
  );
}

function extractPublicContractRows(readmeText: string): ContractRow[] {
  const tableStart = readmeText.indexOf(README_CONTRACT_HEADING);
  if (tableStart === -1) {
    throw new Error(`Missing README heading: ${README_CONTRACT_HEADING}`);
  }

  const outputsStart = readmeText.indexOf('\nOutputs:\n', tableStart);
  if (outputsStart === -1) {
    throw new Error('Missing README public contract table terminator');
  }

  return readmeText
    .slice(tableStart, outputsStart)
    .split('\n')
    .filter((line) => line.startsWith('| ') && !line.includes('---'))
    .slice(1)
    .map((line) => {
      const cells = line
        .split('|')
        .slice(1, -1)
        .map((cell) => cell.trim());
      const [purpose, cliCell, actionCell, workflowCell, configCell] = cells;
      const configCodeSpans = extractCodeSpans(configCell);

      return {
        purpose,
        cliFlags: extractCodeSpans(cliCell).filter((codeSpan) =>
          codeSpan.startsWith('--'),
        ),
        ...(actionCell === 'none'
          ? {}
          : { actionInput: extractCodeSpans(actionCell)[0] }),
        ...(workflowCell === 'none'
          ? {}
          : { workflowInput: extractCodeSpans(workflowCell)[0] }),
        ...(purpose === 'Config file' || configCell.startsWith('Action-only')
          ? {}
          : { configKey: configCodeSpans[0] }),
      };
    });
}

function cliFlagToYargsOption(cliFlag: string): string {
  const flagName = cliFlag.replace(/^--/, '');
  return flagName.startsWith('no-') ? flagName.slice(3) : flagName;
}

function extractYargsOptions(cliArgsSource: string): string[] {
  return uniqueSorted(
    [...cliArgsSource.matchAll(/\.option\('([^']+)'/g)].map(
      (optionMatch) => optionMatch[1],
    ),
  );
}

function extractConfigSchemaKeys(configSchemaSource: string): string[] {
  const objectStart = configSchemaSource.indexOf('.object({');
  const objectEnd = configSchemaSource.indexOf('  })', objectStart);
  if (objectStart === -1 || objectEnd === -1) {
    throw new Error('Could not find config schema object');
  }

  return uniqueSorted(
    [
      ...configSchemaSource
        .slice(objectStart, objectEnd)
        .matchAll(/^ {4}(\w+):/gm),
    ].map((keyMatch) => keyMatch[1]),
  );
}

function extractActionInputs(actionYaml: string): string[] {
  const inputsStart = actionYaml.indexOf('inputs:\n');
  // The inputs block ends where the `outputs:` block (or, without one, `runs:`) starts.
  const outputsStart = actionYaml.indexOf('\noutputs:', inputsStart);
  const runsStart =
    outputsStart === -1
      ? actionYaml.indexOf('\nruns:', inputsStart)
      : outputsStart;
  if (inputsStart === -1 || runsStart === -1) {
    throw new Error('Could not find action inputs block');
  }

  return uniqueSorted(
    [
      ...actionYaml
        .slice(inputsStart, runsStart)
        .matchAll(/^ {2}([a-z0-9-]+):$/gm),
    ].map((inputMatch) => inputMatch[1]),
  );
}

function extractWorkflowInputs(workflowYaml: string): string[] {
  const inputsStart = workflowYaml.indexOf('    inputs:\n');
  const secretsStart = workflowYaml.indexOf('    secrets:', inputsStart);
  if (inputsStart === -1 || secretsStart === -1) {
    throw new Error('Could not find reusable workflow inputs block');
  }

  return uniqueSorted(
    [
      ...workflowYaml
        .slice(inputsStart, secretsStart)
        .matchAll(/^ {6}([a-z0-9_]+):$/gm),
    ].map((inputMatch) => inputMatch[1]),
  );
}

describe('public contract parity', () => {
  const contractRows = extractPublicContractRows(readRepoFile('README.md'));

  test('README public contract table covers CLI flags parsed by yargs', () => {
    // Given
    const cliArgsSource = readRepoFile('src/lib/cli-args.ts');

    // When
    const documentedCliOptions = uniqueSorted(
      contractRows.flatMap((row) => row.cliFlags.map(cliFlagToYargsOption)),
    );
    const yargsOptions = extractYargsOptions(cliArgsSource);

    // Then
    expect(documentedCliOptions).toEqual(yargsOptions);
  });

  test('README public contract table covers config file keys', () => {
    // Given
    const configSchemaSource = readRepoFile('src/schema/config-file.ts');

    // When
    const documentedConfigKeys = uniqueSorted(
      contractRows
        .map((row) => row.configKey)
        .filter((configKey): configKey is string => Boolean(configKey)),
    );
    const schemaKeys = extractConfigSchemaKeys(configSchemaSource);

    // Then
    expect(documentedConfigKeys).toEqual(schemaKeys);
  });

  test('README public contract table covers action inputs', () => {
    // Given
    const actionYaml = readRepoFile('action.yml');

    // When
    const documentedActionInputs = uniqueSorted(
      contractRows
        .map((row) => row.actionInput)
        .filter((actionInput): actionInput is string => Boolean(actionInput)),
    );
    const actionInputs = extractActionInputs(actionYaml);

    // Then
    expect(documentedActionInputs).toEqual(actionInputs);
  });

  test('README public contract table covers reusable workflow inputs', () => {
    // Given
    const workflowYaml = readRepoFile('.github/workflows/changelog.yaml');

    // When
    const documentedWorkflowInputs = uniqueSorted(
      contractRows
        .map((row) => row.workflowInput)
        .filter((workflowInput): workflowInput is string =>
          Boolean(workflowInput),
        ),
    );
    const workflowInputs = extractWorkflowInputs(workflowYaml);

    // Then
    expect(documentedWorkflowInputs).toEqual(workflowInputs);
  });

  test('action and reusable workflow expose the same public inputs', () => {
    // Given
    const actionYaml = readRepoFile('action.yml');
    const workflowYaml = readRepoFile('.github/workflows/changelog.yaml');

    // When
    const actionInputs = extractActionInputs(actionYaml);
    const workflowInputs = extractWorkflowInputs(workflowYaml);
    const workflowInputsAsActionNames = workflowInputs.map((workflowInput) =>
      workflowInput.replaceAll('_', '-'),
    );

    // Then
    expect(uniqueSorted(workflowInputsAsActionNames)).toEqual(actionInputs);
  });

  test('exposes release notes as a documented action output', () => {
    // Given
    const actionPath = 'action.yml';
    const readmePath = 'README.md';

    // When
    const actionYaml = readRepoFile(actionPath);
    const readmeText = readRepoFile(readmePath);

    // Then
    expect(actionYaml).toContain('\noutputs:\n  release-notes:\n');
    expect(actionYaml).toContain(
      'value: ${{ steps.changelog-bot.outputs.release-notes }}',
    );
    expect(actionYaml).toContain('id: changelog-bot');
    expect(actionYaml).toContain('>> "${GITHUB_OUTPUT}"');
    expect(readmeText).toContain('| `release-notes` |');
  });

  test('forwards the changelog drift check through CI wrappers', () => {
    // Given
    const actionPath = 'action.yml';
    const workflowPath = '.github/workflows/changelog.yaml';

    // When
    const actionYaml = readRepoFile(actionPath);
    const workflowYaml = readRepoFile(workflowPath);

    // Then
    expect(actionYaml).toContain('INPUT_CHECK: ${{ inputs.check }}');
    expect(actionYaml).toContain(
      'if [ "${INPUT_CHECK:-}" = "true" ]; then\n          CMD+=(--check)',
    );
    expect(actionYaml).toContain(
      'elif [ "${INPUT_CHECK:-}" = "false" ]; then\n          CMD+=(--no-check)',
    );
    expect(workflowYaml).toContain('check: ${{ inputs.check }}');
  });

  test.each([
    ['', undefined, '', '', undefined],
    ['true', '--check', 'reference', 'true', '--full-changelog'],
    ['false', '--no-check', 'inline', 'false', '--no-full-changelog'],
    ['', undefined, 'plain', 'invalid', undefined],
  ])(
    'executes the action with check %j (%j), heading style %j and Full Changelog %j',
    (input, expectedFlag, headingStyle, fullChangelog, fullChangelogFlag) => {
      // Given
      const actionYaml = readRepoFile('action.yml');
      const runStart = actionYaml.indexOf(
        '      run: |\n        set -euo pipefail',
        actionYaml.indexOf('id: changelog-bot'),
      );
      const runEnd = actionYaml.indexOf('\n# Notes:', runStart);
      if (runStart === -1 || runEnd === -1)
        throw new Error('Action run script not found');
      const script = actionYaml
        .slice(runStart, runEnd)
        .split('\n')
        .slice(1)
        .map((line) => line.replace(/^ {8}/, ''))
        .join('\n');
      const tempDir = mkdtempSync(join(tmpdir(), 'changelog-action-contract-'));
      try {
        const commandPath = join(tempDir, 'corepack');
        const argsPath = join(tempDir, 'args');
        writeFileSync(
          commandPath,
          '#!/bin/bash\nprintf "%s\\0" "$@" > "$CONTRACT_ARGS"\n',
        );
        chmodSync(commandPath, 0o755);

        // When
        const result = spawnSync('bash', ['-c', script], {
          env: {
            PATH: `${tempDir}:${process.env.PATH}`,
            INPUT_MINIMUM_PACKAGE_AGE_DAYS: '0',
            INPUT_CHECK: input,
            INPUT_HEADING_LINK_STYLE: headingStyle,
            INPUT_FULL_CHANGELOG: fullChangelog,
            INPUT_RELEASE_BODY: unsafeDiagnostic,
            INPUT_INSTRUCTIONS: unsafeDiagnostic,
            CONTRACT_ARGS: argsPath,
          },
          encoding: 'utf8',
        });
        // Then
        if (fullChangelog === 'invalid') {
          expect(result.status).toBe(1);
          expect(result.stdout).toContain('Invalid full-changelog');
          return;
        }
        expect(result.status).toBe(0);
        const args = readFileSync(argsPath, 'utf8').split('\0');
        expect(args.includes('--check')).toBe(expectedFlag === '--check');
        expect(args.includes('--no-check')).toBe(expectedFlag === '--no-check');
        expect(args.includes('--heading-link-style')).toBe(
          Boolean(headingStyle),
        );
        if (headingStyle)
          expect(args[args.indexOf('--heading-link-style') + 1]).toBe(
            headingStyle,
          );
        expect(args.includes('--full-changelog')).toBe(
          fullChangelogFlag === '--full-changelog',
        );
        expect(args.includes('--no-full-changelog')).toBe(
          fullChangelogFlag === '--no-full-changelog',
        );
        expect(args[args.indexOf('--release-body') + 1]).toBe(unsafeDiagnostic);
        expect(args[args.indexOf('--instructions') + 1]).toBe(unsafeDiagnostic);
        expect(result.stdout + result.stderr).not.toMatch(
          /synthetic-(?:bearer|private-prompt)|::(?:add-mask|error)::/,
        );
      } finally {
        rmSync(tempDir, { recursive: true, force: true });
      }
    },
  );

  test('forwards the comparison link settings from the reusable workflow', () => {
    const workflow = readRepoFile('.github/workflows/changelog.yaml');
    expect(workflow).toContain(
      'heading-link-style: ${{ inputs.heading_link_style }}',
    );
    expect(workflow).toContain('full-changelog: ${{ inputs.full_changelog }}');
  });

  test('documents every accepted environment variable', () => {
    // Given
    const schema = readRepoFile('src/schema/env.ts');
    const readme = readRepoFile('README.md');

    // When
    const names = [...schema.matchAll(/^ {2}([A-Z][A-Z_]+):/gm)].map(
      (match) => match[1],
    );
    // Then
    expect(names.length).toBeGreaterThan(0);
    for (const name of names) expect(readme).toContain(`\`${name}\``);
  });

  test('forwards the WHY engine and TypeSafe credential through CI wrappers', () => {
    // Given
    const actionPath = 'action.yml';
    const workflowPath = '.github/workflows/changelog.yaml';

    // When
    const actionYaml = readRepoFile(actionPath);
    const workflowYaml = readRepoFile(workflowPath);

    // Then
    expect(actionYaml).toContain(
      "INPUT_WHY_ENGINE: ${{ inputs['why-engine'] }}",
    );
    expect(actionYaml).toContain('CMD+=(--why-engine "${INPUT_WHY_ENGINE}")');
    expect(workflowYaml).toContain('why-engine: ${{ inputs.why_engine }}');
    expect(workflowYaml).toContain(
      'TYPESAFE_API_KEY:\n        required: false',
    );
    expect(workflowYaml).toContain(
      'TYPESAFE_API_KEY: ${{ secrets.TYPESAFE_API_KEY }}',
    );
  });
});

/** How a value travels from an Action input to the CLI. */
type ValueKind =
  /** Free text, sent as `--flag <value>` when non-empty. */
  | 'string'
  /** One of `values`, sent as `--flag <value>` when non-empty. */
  | 'enum'
  /** An integer, sent as `--flag <value>` when non-empty. */
  | 'number'
  /** `'true'` sends the flag and `'false'` sends its `--no-*` form. */
  | 'boolean'
  /** A `--no-*` flag: `'true'` sends it and `'false'` sends the positive form. */
  | 'negated-boolean'
  /** Read by the action itself; never reaches the CLI. */
  | 'action-only';

type PublicOption = {
  /** README purpose cell; rows are compared in README order. */
  purpose: string;
  /** CLI flag as documented; booleans also accept the opposite form. */
  cliFlag?: string;
  /** Composite action input. */
  actionInput?: string;
  /** Reusable workflow input. */
  workflowInput?: string;
  /** Config file key, which is also the parsed CLI option name. */
  configKey?: keyof CliOptions;
  /** How the value is forwarded. */
  kind: ValueKind;
  /** Accepted values of an enum option. */
  values?: readonly string[];
  /** Effective default; undefined when the option is unset or derived at run time. */
  defaultValue?: string | number | boolean;
  /** `default:` declared in action.yml. */
  actionDefault?: string;
  /** `default:` declared in the reusable workflow. */
  workflowDefault?: string;
  /** Why the row is not a plain CLI-backed option on every surface. */
  exception?: string;
};

/**
 * The public contract, one entry per README row. Every surface is checked
 * against this table row by row, so a swapped or dropped mapping fails even
 * when the declared name sets still match.
 */
const PUBLIC_OPTIONS: readonly PublicOption[] = [
  {
    purpose: 'Config file',
    cliFlag: '--config',
    actionInput: 'config-path',
    workflowInput: 'config_path',
    kind: 'string',
    exception: 'not a config key: it selects the config file itself',
  },
  {
    purpose: 'Repository path',
    cliFlag: '--repo-path',
    configKey: 'repoPath',
    kind: 'string',
    defaultValue: '.',
    exception:
      'CLI and config only: the Action and the reusable workflow run from the checkout root',
  },
  {
    purpose: 'Changelog path',
    cliFlag: '--changelog-path',
    actionInput: 'changelog-path',
    workflowInput: 'changelog_path',
    configKey: 'changelogPath',
    kind: 'string',
    defaultValue: 'CHANGELOG.md',
  },
  {
    purpose: 'PR base branch',
    cliFlag: '--base-branch',
    actionInput: 'base-branch',
    workflowInput: 'base_branch',
    configKey: 'baseBranch',
    kind: 'string',
    defaultValue: 'main',
  },
  {
    purpose: 'Provider',
    cliFlag: '--provider',
    actionInput: 'provider',
    workflowInput: 'provider',
    configKey: 'provider',
    kind: 'enum',
    values: ['openai', 'anthropic', 'gemini', 'xai'],
    defaultValue: 'openai',
  },
  {
    purpose: 'Release ref',
    cliFlag: '--release-tag',
    actionInput: 'release-tag',
    workflowInput: 'release_tag',
    configKey: 'releaseTag',
    kind: 'string',
    exception: 'derived at run time: the latest tag, or HEAD',
  },
  {
    purpose: 'Version label',
    cliFlag: '--release-name',
    actionInput: 'release-name',
    workflowInput: 'release_name',
    configKey: 'releaseName',
    kind: 'string',
    exception: 'derived at run time from the release ref',
  },
  {
    purpose: 'Release notes body',
    cliFlag: '--release-body',
    actionInput: 'release-body',
    workflowInput: 'release_body',
    configKey: 'releaseBody',
    kind: 'string',
    defaultValue: '',
  },
  {
    purpose: 'Output language',
    cliFlag: '--language',
    actionInput: 'language',
    workflowInput: 'language',
    configKey: 'language',
    kind: 'string',
    defaultValue: 'en',
  },
  {
    purpose: 'Changelog audience',
    cliFlag: '--audience',
    actionInput: 'audience',
    workflowInput: 'audience',
    configKey: 'audience',
    kind: 'enum',
    values: ['all', 'user'],
    defaultValue: 'all',
  },
  {
    purpose: 'Extra instructions',
    cliFlag: '--instructions',
    actionInput: 'instructions',
    workflowInput: 'instructions',
    configKey: 'instructions',
    kind: 'string',
  },
  {
    purpose: 'Instructions file',
    cliFlag: '--instructions-file',
    actionInput: 'instructions-file',
    workflowInput: 'instructions_file',
    configKey: 'instructionsFile',
    kind: 'string',
  },
  {
    purpose: 'Output destination',
    cliFlag: '--output',
    actionInput: 'output',
    workflowInput: 'output',
    configKey: 'output',
    kind: 'enum',
    values: ['pull-request', 'file', 'stdout'],
    defaultValue: 'pull-request',
  },
  {
    purpose: 'Version heading links',
    cliFlag: '--heading-link-style',
    actionInput: 'heading-link-style',
    workflowInput: 'heading_link_style',
    configKey: 'headingLinkStyle',
    kind: 'enum',
    values: ['reference', 'inline', 'plain'],
    defaultValue: 'reference',
  },
  {
    purpose: 'Full Changelog line',
    cliFlag: '--full-changelog',
    actionInput: 'full-changelog',
    workflowInput: 'full_changelog',
    configKey: 'fullChangelog',
    kind: 'boolean',
    defaultValue: true,
  },
  {
    purpose: 'Changelog drift check',
    cliFlag: '--check',
    actionInput: 'check',
    workflowInput: 'check',
    configKey: 'check',
    kind: 'boolean',
    defaultValue: false,
  },
  {
    purpose: 'Preview only',
    cliFlag: '--dry-run',
    actionInput: 'dry-run',
    workflowInput: 'dry_run',
    configKey: 'dryRun',
    kind: 'boolean',
    defaultValue: false,
  },
  {
    purpose: 'JSON dry-run report',
    cliFlag: '--dry-run-json-report',
    actionInput: 'dry-run-json-report',
    workflowInput: 'dry_run_json_report',
    configKey: 'dryRunJsonReport',
    kind: 'boolean',
    defaultValue: false,
  },
  {
    purpose: 'Fail on provider errors',
    cliFlag: '--fail-on-llm-error',
    actionInput: 'fail-on-llm-error',
    workflowInput: 'fail_on_llm_error',
    configKey: 'failOnLlmError',
    kind: 'boolean',
    defaultValue: false,
  },
  {
    purpose: 'Require provider key',
    cliFlag: '--require-provider',
    actionInput: 'require-provider',
    workflowInput: 'require_provider',
    configKey: 'requireProvider',
    kind: 'boolean',
    defaultValue: false,
  },
  {
    purpose: 'Deterministic mode',
    cliFlag: '--no-ai',
    actionInput: 'no-ai',
    workflowInput: 'no_ai',
    configKey: 'noAi',
    kind: 'negated-boolean',
    defaultValue: false,
    exception:
      'alias: yargs parses `--no-ai` and `--ai` as the `ai` option, stored inverted as `noAi`',
  },
  {
    purpose: 'WHY extraction',
    cliFlag: '--why',
    actionInput: 'why',
    workflowInput: 'why',
    configKey: 'why',
    kind: 'boolean',
    defaultValue: false,
  },
  {
    purpose: 'WHY engine',
    cliFlag: '--why-engine',
    actionInput: 'why-engine',
    workflowInput: 'why_engine',
    configKey: 'whyEngine',
    kind: 'enum',
    values: ['llm', 'jev'],
    defaultValue: 'llm',
  },
  {
    purpose: 'WHY PR limit',
    cliFlag: '--why-max-prs',
    actionInput: 'why-max-prs',
    workflowInput: 'why_max_prs',
    configKey: 'whyMaxPrs',
    kind: 'number',
    defaultValue: 30,
  },
  {
    purpose: 'WHY chars per PR',
    cliFlag: '--why-max-chars-per-pr',
    actionInput: 'why-max-chars-per-pr',
    workflowInput: 'why_max_chars_per_pr',
    configKey: 'whyMaxCharsPerPr',
    kind: 'number',
    defaultValue: 800,
  },
  {
    purpose: 'WHY confidence',
    cliFlag: '--why-confidence',
    actionInput: 'why-confidence',
    workflowInput: 'why_confidence',
    configKey: 'whyConfidence',
    kind: 'enum',
    values: ['low', 'medium', 'high'],
    defaultValue: 'medium',
  },
  {
    purpose: 'WHY label',
    cliFlag: '--why-label',
    actionInput: 'why-label',
    workflowInput: 'why_label',
    configKey: 'whyLabel',
    kind: 'string',
    defaultValue: 'Why',
  },
  {
    purpose: 'CLI package version',
    actionInput: 'npm-version',
    workflowInput: 'npm_version',
    kind: 'action-only',
    defaultValue: 'latest',
    actionDefault: 'latest',
    exception:
      'Action-only: picks the package version; the reusable workflow declares no default and the action reads an empty value as latest',
  },
  {
    purpose: 'Package age guard',
    actionInput: 'minimum-package-age-days',
    workflowInput: 'minimum_package_age_days',
    kind: 'action-only',
    defaultValue: '0',
    actionDefault: '0',
    workflowDefault: '0',
    exception: "Action-only: becomes pnpm's minimum-release-age, in minutes",
  },
];

function optionForActionInput(actionInput: string): PublicOption | undefined {
  return PUBLIC_OPTIONS.find((option) => option.actionInput === actionInput);
}

function actionEnvName(actionInput: string): string {
  return `INPUT_${actionInput.toUpperCase().replaceAll('-', '_')}`;
}

/** `--check` <-> `--no-check` and `--no-ai` <-> `--ai`. */
function oppositeFlag(cliFlag: string): string {
  return cliFlag.startsWith('--no-')
    ? `--${cliFlag.slice('--no-'.length)}`
    : `--no-${cliFlag.slice('--'.length)}`;
}

function inputsExpression(name: string): string {
  return '${{ inputs.' + name + ' }}';
}

/** Name of the input a `${{ inputs.x }}` or `${{ inputs['x'] }}` value reads. */
function referencedInput(expression: string): string | undefined {
  const inputMatch =
    /^\$\{\{\s*inputs(?:\.([a-z0-9_]+)|\[\s*(['"])([a-z0-9_-]+)\2\s*\])\s*\}\}$/.exec(
      unquoteYamlScalar(expression),
    );
  return inputMatch ? (inputMatch[1] ?? inputMatch[3]) : undefined;
}

function describeDefault(value: string | undefined): string {
  return value === undefined ? 'no default' : `default '${value}'`;
}

function unquoteYamlScalar(value: string): string {
  const quotedMatch = /^(['"])(.*)\1$/.exec(value.trim());
  return quotedMatch ? quotedMatch[2] : value.trim();
}

/** Text between `start` (searched from `anchor`) and the next `end`. */
function sliceBlock(
  text: string,
  anchor: string,
  start: string,
  end: string,
  label: string,
): string {
  const anchorIndex = text.indexOf(anchor);
  const startIndex = anchorIndex === -1 ? -1 : text.indexOf(start, anchorIndex);
  const endIndex =
    startIndex === -1 ? -1 : text.indexOf(end, startIndex + start.length);
  if (endIndex === -1) throw new Error(`Could not find ${label}`);
  return text.slice(startIndex + start.length, endIndex);
}

/** `key: value` lines at exactly `indent` spaces, in file order. */
function readKeyValueLines(
  block: string,
  indent: number,
): Array<[key: string, value: string]> {
  const linePattern = new RegExp(`^ {${indent}}([A-Za-z0-9_-]+): (.+)$`);
  return block.split('\n').flatMap((line): Array<[string, string]> => {
    const lineMatch = linePattern.exec(line);
    return lineMatch ? [[lineMatch[1], lineMatch[2].trim()]] : [];
  });
}

/** Input declarations (`name:` plus indented properties) at `nameIndent`. */
function readInputDeclarations(
  block: string,
  nameIndent: number,
): Map<string, Map<string, string>> {
  const declarations = new Map<string, Map<string, string>>();
  const namePattern = new RegExp(`^ {${nameIndent}}([a-z0-9_-]+):$`);
  const propertyPattern = new RegExp(`^ {${nameIndent + 2}}([a-z]+): (.*)$`);
  let current: Map<string, string> | undefined;
  for (const line of block.split('\n')) {
    const nameMatch = namePattern.exec(line);
    if (nameMatch) {
      current = new Map();
      declarations.set(nameMatch[1], current);
      continue;
    }
    const propertyMatch = propertyPattern.exec(line);
    if (propertyMatch && current) {
      current.set(propertyMatch[1], unquoteYamlScalar(propertyMatch[2]));
    }
  }
  return declarations;
}

function readPublicContractCells(readmeText: string): string[][] {
  const tableStart = readmeText.indexOf(README_CONTRACT_HEADING);
  const outputsStart =
    tableStart === -1 ? -1 : readmeText.indexOf('\nOutputs:\n', tableStart);
  if (outputsStart === -1) {
    throw new Error('Could not find the README public contract table');
  }

  return readmeText
    .slice(tableStart, outputsStart)
    .split('\n')
    .filter((line) => line.startsWith('| ') && !line.includes('---'))
    .slice(1)
    .map((line) =>
      line
        .split('|')
        .slice(1, -1)
        .map((cell) => cell.trim()),
    );
}

function documentedCliFlags(option: PublicOption): string[] {
  if (!option.cliFlag) return [];
  return option.kind === 'boolean' || option.kind === 'negated-boolean'
    ? [option.cliFlag, oppositeFlag(option.cliFlag)]
    : [option.cliFlag];
}

/** README contract table against PUBLIC_OPTIONS, row by row. */
function collectReadmeProblems(readmeText: string): string[] {
  const rows = readPublicContractCells(readmeText);
  const problems: string[] = [];
  if (rows.length !== PUBLIC_OPTIONS.length) {
    problems.push(
      `README: the table has ${rows.length} rows, the contract has ${PUBLIC_OPTIONS.length}`,
    );
  }
  PUBLIC_OPTIONS.forEach((option, index) => {
    const cells = rows[index];
    if (!cells) return;
    const [purpose, cliCell, actionCell, workflowCell, configCell] = cells;
    const prefix = `README: ${option.purpose}:`;
    if (purpose !== option.purpose) {
      problems.push(`${prefix} row ${index + 1} is "${purpose}"`);
      return;
    }
    const cliFlags = extractCodeSpans(cliCell);
    const expectedCliFlags = documentedCliFlags(option);
    if (cliCell !== 'none' && cliFlags.length === 0) {
      problems.push(`${prefix} CLI cell "${cliCell}" is neither none nor code`);
    } else if (cliFlags.join(' ') !== expectedCliFlags.join(' ')) {
      problems.push(
        `${prefix} CLI flags ${JSON.stringify(cliFlags)}, expected ${JSON.stringify(expectedCliFlags)}`,
      );
    }
    for (const [label, cell, expected] of [
      ['action input', actionCell, option.actionInput],
      ['workflow input', workflowCell, option.workflowInput],
    ] as const) {
      const documented =
        cell === 'none' ? undefined : extractCodeSpans(cell)[0];
      if (cell !== 'none' && documented === undefined) {
        problems.push(
          `${prefix} ${label} cell "${cell}" is neither none nor code`,
        );
      } else if (documented !== expected) {
        problems.push(
          `${prefix} ${label} ${documented ?? 'none'}, expected ${expected ?? 'none'}`,
        );
      }
    }
    const configKey = configCell.startsWith('`')
      ? extractCodeSpans(configCell)[0]
      : undefined;
    if (configKey !== option.configKey) {
      problems.push(
        `${prefix} config key ${configKey ?? 'none'}, expected ${option.configKey ?? 'none'}`,
      );
    }
    if (option.kind === 'enum') {
      const unknownValues = extractCodeSpans(configCell)
        .slice(1)
        .filter((codeSpan) => !(option.values ?? []).includes(codeSpan));
      if (unknownValues.length > 0) {
        problems.push(
          `${prefix} config cell names ${JSON.stringify(unknownValues)}, which are not ${option.cliFlag} values`,
        );
      }
    }
    if (option.defaultValue !== undefined) {
      const documentedDefault =
        option.defaultValue === ''
          ? 'default empty'
          : `default \`${String(option.defaultValue)}\``;
      if (!configCell.includes(documentedDefault)) {
        problems.push(
          `${prefix} config cell "${configCell}" does not say ${documentedDefault}`,
        );
      }
    }
  });
  return problems;
}

/** The reusable workflow's `with:` block feeds each action input from its own input. */
function collectWorkflowForwardingProblems(workflowYaml: string): string[] {
  const forwarded = readKeyValueLines(
    sliceBlock(
      workflowYaml,
      'uses: necoz-oss/changelog-bot@',
      '\n        with:\n',
      '\n        env:\n',
      'the action step with: block in the reusable workflow',
    ),
    10,
  );
  const problems: string[] = [];
  for (const [actionInput, expression] of forwarded) {
    const option = optionForActionInput(actionInput);
    if (!option?.workflowInput) {
      problems.push(
        `reusable workflow with: ${actionInput}: not a contract input`,
      );
      continue;
    }
    if (referencedInput(expression) !== option.workflowInput) {
      problems.push(
        `reusable workflow with: ${actionInput}: forwarded from ${expression}, expected ${inputsExpression(option.workflowInput)}`,
      );
    }
  }
  for (const option of PUBLIC_OPTIONS) {
    if (!option.actionInput || !option.workflowInput) continue;
    const count = forwarded.filter(
      ([actionInput]) => actionInput === option.actionInput,
    ).length;
    if (count !== 1) {
      problems.push(
        `reusable workflow with: ${option.actionInput}: forwarded ${count} times, expected once`,
      );
    }
  }
  return problems;
}

/** Inputs stay optional, of `type` when given, with only the contract's defaults. */
function collectDeclarationProblems(
  surface: string,
  declarations: Map<string, Map<string, string>>,
  expected: Array<[name: string, defaultValue: string | undefined]>,
  type?: string,
): string[] {
  return expected.flatMap(([name, defaultValue]) => {
    const prefix = `${surface}: ${name}:`;
    const declaration = declarations.get(name);
    if (!declaration) return [`${prefix} not declared`];
    const problems: string[] = [];
    // WHY: GitHub treats an omitted `required` as false.
    const required = declaration.get('required') ?? 'false';
    if (required !== 'false') {
      problems.push(`${prefix} required is ${required}, expected false`);
    }
    if (type && declaration.get('type') !== type) {
      problems.push(
        `${prefix} type is ${declaration.get('type') ?? 'unset'}, expected ${type}`,
      );
    }
    if (declaration.get('default') !== defaultValue) {
      problems.push(
        `${prefix} ${describeDefault(declaration.get('default'))}, expected ${describeDefault(defaultValue)}`,
      );
    }
    return problems;
  });
}

function collectWorkflowInputProblems(workflowYaml: string): string[] {
  const declarations = readInputDeclarations(
    sliceBlock(
      workflowYaml,
      'workflow_call:',
      '    inputs:\n',
      '    secrets:',
      'the reusable workflow inputs block',
    ),
    6,
  );
  return collectDeclarationProblems(
    'reusable workflow inputs',
    declarations,
    PUBLIC_OPTIONS.flatMap((option): Array<[string, string | undefined]> =>
      option.workflowInput
        ? [[option.workflowInput, option.workflowDefault]]
        : [],
    ),
    'string',
  );
}

function collectActionInputProblems(actionYaml: string): string[] {
  const inputsEnd = actionYaml.includes('\noutputs:')
    ? '\noutputs:'
    : '\nruns:';
  const declarations = readInputDeclarations(
    sliceBlock(
      actionYaml,
      '\ninputs:\n',
      '\ninputs:\n',
      inputsEnd,
      'the action inputs block',
    ),
    2,
  );
  return collectDeclarationProblems(
    'action inputs',
    declarations,
    PUBLIC_OPTIONS.flatMap((option): Array<[string, string | undefined]> =>
      option.actionInput ? [[option.actionInput, option.actionDefault]] : [],
    ),
  );
}

/** The action step reads each input into its own `INPUT_*` variable. */
function collectActionEnvProblems(actionYaml: string): string[] {
  const inputVariables = readKeyValueLines(
    sliceBlock(
      actionYaml,
      'id: changelog-bot',
      '\n      env:\n',
      '\n      run: |',
      'the action step env block',
    ),
    8,
  ).filter(([name]) => name.startsWith('INPUT_'));
  const problems: string[] = [];
  for (const option of PUBLIC_OPTIONS) {
    if (!option.actionInput) continue;
    const envName = actionEnvName(option.actionInput);
    const matches = inputVariables.filter(([name]) => name === envName);
    if (matches.length !== 1) {
      problems.push(
        `action env: ${option.actionInput}: ${envName} is set ${matches.length} times, expected once`,
      );
      continue;
    }
    if (referencedInput(matches[0][1]) !== option.actionInput) {
      problems.push(
        `action env: ${option.actionInput}: ${envName} reads ${matches[0][1]}, expected inputs['${option.actionInput}']`,
      );
    }
  }
  for (const [name] of inputVariables) {
    const known = PUBLIC_OPTIONS.some(
      (option) =>
        option.actionInput !== undefined &&
        actionEnvName(option.actionInput) === name,
    );
    if (!known) problems.push(`action env: ${name}: not a contract input`);
  }
  return problems;
}

type ActionRunCase = {
  /** Action input set for this run; every other input is empty. */
  input?: string;
  value: string;
  /** CLI arguments expected after the package spec. */
  flags: string[];
  /** Version expected in `@nyaomaru/changelog-bot@<version>`. */
  packageVersion?: string;
  /** Expected pnpm minimum-release-age. */
  ageMinutes?: number;
};

function actionRunCases(): ActionRunCase[] {
  const cases: ActionRunCase[] = [{ value: '', flags: [] }];
  for (const option of PUBLIC_OPTIONS) {
    const { actionInput, cliFlag } = option;
    if (!actionInput || !cliFlag) continue;
    switch (option.kind) {
      case 'string': {
        const value = `two words for ${actionInput}`;
        cases.push({ input: actionInput, value, flags: [cliFlag, value] });
        break;
      }
      case 'number':
        cases.push({ input: actionInput, value: '12', flags: [cliFlag, '12'] });
        break;
      case 'enum':
        for (const value of option.values ?? []) {
          cases.push({ input: actionInput, value, flags: [cliFlag, value] });
        }
        break;
      case 'boolean':
      case 'negated-boolean':
        cases.push(
          { input: actionInput, value: 'true', flags: [cliFlag] },
          {
            input: actionInput,
            value: 'false',
            flags: [oppositeFlag(cliFlag)],
          },
        );
        break;
    }
  }
  // WHY: the reusable workflow forwards an omitted npm_version as an empty
  // value, which the action resolves to `latest` (README, CLI package version).
  cases.push(
    { input: 'npm-version', value: '', flags: [], packageVersion: 'latest' },
    {
      input: 'npm-version',
      value: '1.2.3',
      flags: [],
      packageVersion: '1.2.3',
    },
    {
      input: 'minimum-package-age-days',
      value: '2',
      flags: [],
      ageMinutes: 2 * 24 * 60,
    },
    {
      input: 'minimum-package-age-days',
      value: '010',
      flags: [],
      ageMinutes: 10 * 24 * 60,
    },
  );
  return cases;
}

function extractActionRunScript(actionYaml: string): string {
  const runStart = actionYaml.indexOf(
    '      run: |\n        set -euo pipefail',
    actionYaml.indexOf('id: changelog-bot'),
  );
  const runEnd = actionYaml.indexOf('\n# Notes:', runStart);
  if (runStart === -1 || runEnd === -1) {
    throw new Error('Action run script not found');
  }
  return actionYaml
    .slice(runStart, runEnd)
    .split('\n')
    .slice(1)
    .map((line) => line.replace(/^ {8}/, ''))
    .join('\n');
}

/** Runs the action script with a stubbed `corepack` once per case. */
function collectActionRunProblems(actionYaml: string): string[] {
  const script = extractActionRunScript(actionYaml);
  const tempDir = mkdtempSync(join(tmpdir(), 'changelog-action-mapping-'));
  const problems: string[] = [];
  try {
    const commandPath = join(tempDir, 'corepack');
    const argsPath = join(tempDir, 'args');
    writeFileSync(
      commandPath,
      '#!/bin/bash\nprintf "%s\\0" "$@" > "$CONTRACT_ARGS"\n',
    );
    chmodSync(commandPath, 0o755);
    // A fixed delimiter keeps the `output: stdout` case off the host's openssl.
    const opensslPath = join(tempDir, 'openssl');
    writeFileSync(opensslPath, '#!/bin/bash\necho 0123456789abcdef\n');
    chmodSync(opensslPath, 0o755);
    // Omitted inputs reach the script as empty values, and inputs with an
    // action default as that default.
    const omittedInputs = Object.fromEntries(
      PUBLIC_OPTIONS.flatMap((option): Array<[string, string]> =>
        option.actionInput
          ? [[actionEnvName(option.actionInput), option.actionDefault ?? '']]
          : [],
      ),
    );

    for (const runCase of actionRunCases()) {
      rmSync(argsPath, { force: true });
      const label = `action run: ${runCase.input ?? 'all inputs omitted'}=${JSON.stringify(runCase.value)}:`;
      const result = spawnSync('bash', ['-c', script], {
        env: {
          ...omittedInputs,
          ...(runCase.input
            ? { [actionEnvName(runCase.input)]: runCase.value }
            : {}),
          PATH: `${tempDir}:${process.env.PATH ?? ''}`,
          GITHUB_OUTPUT: join(tempDir, 'github-output'),
          CONTRACT_ARGS: argsPath,
        },
        encoding: 'utf8',
      });
      if (result.status !== 0 || !existsSync(argsPath)) {
        problems.push(
          `${label} exited ${result.status} without running the CLI: ${`${result.stdout}${result.stderr}`.trim()}`,
        );
        continue;
      }
      const sent = readFileSync(argsPath, 'utf8').split('\0').slice(0, -1);
      const expected = [
        'pnpm',
        `--config.minimum-release-age=${runCase.ageMinutes ?? 0}`,
        'dlx',
        `@nyaomaru/changelog-bot@${runCase.packageVersion ?? 'latest'}`,
        ...runCase.flags,
      ];
      if (JSON.stringify(sent) !== JSON.stringify(expected)) {
        problems.push(
          `${label} sent ${JSON.stringify(sent)}, expected ${JSON.stringify(expected)}`,
        );
      }
    }
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
  return problems;
}

type ConfigValue = string | number | boolean;

type PrecedenceCase = [
  label: string,
  configKey: keyof CliOptions,
  configValue: ConfigValue,
  argv: string[],
  expected: ConfigValue,
];

/** Config values, each with CLI arguments that must override it. */
function overrideSamples(
  option: PublicOption,
  cliFlag: string,
): Array<[configured: ConfigValue, argv: string[], explicit: ConfigValue]> {
  switch (option.kind) {
    case 'string': {
      const explicit = `cli ${option.configKey}`;
      return [[`config ${option.configKey}`, [cliFlag, explicit], explicit]];
    }
    case 'number':
      return [[7, [cliFlag, '12'], 12]];
    case 'enum': {
      const values = option.values ?? [];
      const configured = values.find((value) => value !== option.defaultValue);
      const explicit =
        values.find(
          (value) => value !== configured && value !== option.defaultValue,
        ) ?? values.find((value) => value !== configured);
      if (!configured || !explicit) {
        throw new Error(`${cliFlag} needs at least two enum values`);
      }
      return [[configured, [cliFlag, explicit], explicit]];
    }
    case 'boolean':
    case 'negated-boolean': {
      // Both directions, so an explicit false is never lost to a true config.
      const defaultValue = option.defaultValue === true;
      const flagFor = (value: boolean) =>
        value ? cliFlag : oppositeFlag(cliFlag);
      return [
        [!defaultValue, [flagFor(defaultValue)], defaultValue],
        [defaultValue, [flagFor(!defaultValue)], !defaultValue],
      ];
    }
    default:
      return [];
  }
}

function precedenceCases(): PrecedenceCase[] {
  return PUBLIC_OPTIONS.flatMap((option): PrecedenceCase[] => {
    const { cliFlag, configKey } = option;
    if (!cliFlag || !configKey) return [];
    const samples = overrideSamples(option, cliFlag);
    if (samples.length === 0) return [];
    const [configured] = samples[0];
    return [
      [
        `${cliFlag} omitted keeps the config value ${JSON.stringify(configured)}`,
        configKey,
        configured,
        [],
        configured,
      ],
      ...samples.map(([configValue, argv, explicit]): PrecedenceCase => [
        `${argv[0]} overrides the config value ${JSON.stringify(configValue)}`,
        configKey,
        configValue,
        argv,
        explicit,
      ]),
    ];
  });
}

type EnumCase = [
  label: string,
  configKey: keyof CliOptions,
  cliFlag: string,
  value: string,
];

function enumCases(): EnumCase[] {
  return PUBLIC_OPTIONS.flatMap((option): EnumCase[] => {
    const { cliFlag, configKey } = option;
    if (option.kind !== 'enum' || !cliFlag || !configKey) return [];
    return (option.values ?? []).map((value): EnumCase => [
      `${cliFlag} ${value}`,
      configKey,
      cliFlag,
      value,
    ]);
  });
}

function replaceOnce(
  text: string,
  search: string,
  replacement: string,
): string {
  const first = text.indexOf(search);
  if (first === -1 || text.indexOf(search, first + 1) !== -1) {
    throw new Error(
      `Drift fixture is stale: expected exactly one ${JSON.stringify(search)}`,
    );
  }
  return text.slice(0, first) + replacement + text.slice(first + search.length);
}

type DriftCase = [
  drift: string,
  file: string,
  check: (text: string) => string[],
  edits: Array<[search: string, replacement: string]>,
  expectedProblem: string,
];

const README_PATH = 'README.md';
const ACTION_PATH = 'action.yml';
const WORKFLOW_PATH = '.github/workflows/changelog.yaml';

/** Intentional drift, applied to the real file text in memory. */
const DRIFT_CASES: DriftCase[] = [
  [
    'the workflow feeds release-tag and release-name from each other',
    WORKFLOW_PATH,
    collectWorkflowForwardingProblems,
    [
      [
        'release-tag: ${{ inputs.release_tag }}',
        'release-tag: ${{ inputs.release_name }}',
      ],
      [
        'release-name: ${{ inputs.release_name }}',
        'release-name: ${{ inputs.release_tag }}',
      ],
    ],
    'reusable workflow with: release-tag: forwarded from ${{ inputs.release_name }}',
  ],
  [
    'the workflow feeds no-ai from why',
    WORKFLOW_PATH,
    collectWorkflowForwardingProblems,
    [['no-ai: ${{ inputs.no_ai }}', 'no-ai: ${{ inputs.why }}']],
    'reusable workflow with: no-ai: forwarded from ${{ inputs.why }}',
  ],
  [
    'the workflow stops forwarding why-label',
    WORKFLOW_PATH,
    collectWorkflowForwardingProblems,
    [['          why-label: ${{ inputs.why_label }}\n', '']],
    'reusable workflow with: why-label: forwarded 0 times',
  ],
  [
    "the workflow gives dry_run a default: 'false'",
    WORKFLOW_PATH,
    collectWorkflowInputProblems,
    [['      dry_run:\n', "      dry_run:\n        default: 'false'\n"]],
    "reusable workflow inputs: dry_run: default 'false', expected no default",
  ],
  [
    'the workflow makes release_tag required',
    WORKFLOW_PATH,
    collectWorkflowInputProblems,
    [
      [
        '      release_tag:\n        required: false\n',
        '      release_tag:\n        required: true\n',
      ],
    ],
    'reusable workflow inputs: release_tag: required is true',
  ],
  [
    "the action gives dry-run a default: 'false'",
    ACTION_PATH,
    collectActionInputProblems,
    [['  dry-run:\n', "  dry-run:\n    default: 'false'\n"]],
    "action inputs: dry-run: default 'false', expected no default",
  ],
  [
    'the action env reads release-tag and release-name from each other',
    ACTION_PATH,
    collectActionEnvProblems,
    [
      [
        "INPUT_RELEASE_TAG: ${{ inputs['release-tag'] }}",
        "INPUT_RELEASE_TAG: ${{ inputs['release-name'] }}",
      ],
      [
        "INPUT_RELEASE_NAME: ${{ inputs['release-name'] }}",
        "INPUT_RELEASE_NAME: ${{ inputs['release-tag'] }}",
      ],
    ],
    "action env: release-tag: INPUT_RELEASE_TAG reads ${{ inputs['release-name'] }}",
  ],
  [
    'the action env feeds why-max-prs from why-max-chars-per-pr',
    ACTION_PATH,
    collectActionEnvProblems,
    [
      [
        "INPUT_WHY_MAX_PRS: ${{ inputs['why-max-prs'] }}",
        "INPUT_WHY_MAX_PRS: ${{ inputs['why-max-chars-per-pr'] }}",
      ],
    ],
    "action env: why-max-prs: INPUT_WHY_MAX_PRS reads ${{ inputs['why-max-chars-per-pr'] }}",
  ],
  [
    'the action sends the tag as --release-name and the name as --release-tag',
    ACTION_PATH,
    collectActionRunProblems,
    [
      [
        'CMD+=(--release-tag "${INPUT_RELEASE_TAG}")',
        'CMD+=(--release-name "${INPUT_RELEASE_TAG}")',
      ],
      [
        'CMD+=(--release-name "${INPUT_RELEASE_NAME}")',
        'CMD+=(--release-tag "${INPUT_RELEASE_NAME}")',
      ],
    ],
    'action run: release-tag="two words for release-tag": sent',
  ],
  [
    "the action drops the 'false' branch of dry-run",
    ACTION_PATH,
    collectActionRunProblems,
    [
      [
        '        elif [ "${INPUT_DRY_RUN:-}" = "false" ]; then\n          CMD+=(--no-dry-run)\n',
        '',
      ],
    ],
    'action run: dry-run="false": sent',
  ],
  [
    "the action sends --ai for no-ai 'true'",
    ACTION_PATH,
    collectActionRunProblems,
    [['CMD+=(--no-ai)', 'CMD+=(--ai)']],
    'action run: no-ai="true": sent',
  ],
  [
    'the action stops reading an empty npm-version as latest',
    ACTION_PATH,
    collectActionRunProblems,
    [
      [
        '@nyaomaru/changelog-bot@"${INPUT_NPM_VERSION:-latest}"',
        '@nyaomaru/changelog-bot@"${INPUT_NPM_VERSION}"',
      ],
    ],
    'action run: npm-version="": sent',
  ],
  [
    'the action reads minimum-package-age-days as octal',
    ACTION_PATH,
    collectActionRunProblems,
    [
      [
        '$(( 10#${INPUT_MINIMUM_PACKAGE_AGE_DAYS} ))',
        '$(( ${INPUT_MINIMUM_PACKAGE_AGE_DAYS} ))',
      ],
    ],
    'action run: minimum-package-age-days="010": sent',
  ],
  [
    'the README names the wrong workflow input for Release ref',
    README_PATH,
    collectReadmeProblems,
    [['`release_tag`', '`release_name`']],
    'README: Release ref: workflow input release_name, expected release_tag',
  ],
  [
    'the README lists an audience value the CLI does not accept',
    README_PATH,
    collectReadmeProblems,
    [['accepts `all` or `user`', 'accepts `all` or `users`']],
    'README: Changelog audience: config cell names ["users"]',
  ],
  [
    'the README documents the wrong WHY PR limit default',
    README_PATH,
    collectReadmeProblems,
    [['`whyMaxPrs`, default `30`', '`whyMaxPrs`, default `20`']],
    'README: WHY PR limit: config cell',
  ],
];

describe('public contract mappings', () => {
  test('README contract table matches the contract row by row', () => {
    expect(collectReadmeProblems(readRepoFile(README_PATH))).toEqual([]);
  });

  test('every row that skips a surface or aliases a flag names its exception', () => {
    const unexplained = PUBLIC_OPTIONS.filter(
      (option) =>
        (!option.cliFlag ||
          !option.actionInput ||
          !option.workflowInput ||
          !option.configKey ||
          option.kind === 'negated-boolean' ||
          option.kind === 'action-only') &&
        !option.exception,
    ).map((option) => option.purpose);

    expect(unexplained).toEqual([]);
  });

  test('every action input has a forwarding case', () => {
    const coveredInputs = new Set(
      actionRunCases().map((runCase) => runCase.input),
    );
    const uncovered = PUBLIC_OPTIONS.flatMap((option) =>
      option.actionInput && !coveredInputs.has(option.actionInput)
        ? [option.actionInput]
        : [],
    );

    expect(uncovered).toEqual([]);
  });

  test('reusable workflow forwards each input to its own action input', () => {
    expect(
      collectWorkflowForwardingProblems(readRepoFile(WORKFLOW_PATH)),
    ).toEqual([]);
  });

  test('reusable workflow inputs are optional strings with only the documented defaults', () => {
    expect(collectWorkflowInputProblems(readRepoFile(WORKFLOW_PATH))).toEqual(
      [],
    );
  });

  test('action inputs are optional with only the documented defaults', () => {
    expect(collectActionInputProblems(readRepoFile(ACTION_PATH))).toEqual([]);
  });

  test('action step reads each input into its own INPUT_ variable', () => {
    expect(collectActionEnvProblems(readRepoFile(ACTION_PATH))).toEqual([]);
  });

  test('action script forwards each input as exactly its own arguments', () => {
    expect(collectActionRunProblems(readRepoFile(ACTION_PATH))).toEqual([]);
  });

  test('CLI defaults match the documented defaults', async () => {
    // Given
    const cwd = mkdtempSync(join(tmpdir(), 'changelog-contract-defaults-'));
    try {
      // When
      const options = await parseCliArgs(['node', 'cli'], { cwd });
      const problems = PUBLIC_OPTIONS.flatMap((option) => {
        if (!option.cliFlag || !option.configKey) return [];
        const actual = options[option.configKey];
        return actual === option.defaultValue
          ? []
          : [
              `CLI: ${option.cliFlag}: default ${JSON.stringify(actual)}, expected ${JSON.stringify(option.defaultValue)}`,
            ];
      });

      // Then
      expect(problems).toEqual([]);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  test('CLI --config loads the named file instead of changelog-bot.config.json', async () => {
    // Given
    const cwd = mkdtempSync(join(tmpdir(), 'changelog-contract-config-'));
    try {
      writeFileSync(
        join(cwd, 'changelog-bot.config.json'),
        JSON.stringify({ language: 'de', whyLabel: 'Default file' }),
      );
      writeFileSync(
        join(cwd, 'named config.json'),
        JSON.stringify({ language: 'nl' }),
      );

      // When
      const options = await parseCliArgs(
        ['node', 'cli', '--config', 'named config.json'],
        { cwd },
      );

      // Then
      expect(options.language).toBe('nl');
      expect(options.whyLabel).toBe('Why');
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  test.each(enumCases())(
    'CLI flag and config file accept %s',
    async (_label, configKey, cliFlag, value) => {
      // Given
      const cwd = mkdtempSync(join(tmpdir(), 'changelog-contract-enum-'));
      try {
        // When
        const fromFlag = await parseCliArgs(['node', 'cli', cliFlag, value], {
          cwd,
        });
        writeFileSync(
          join(cwd, 'changelog-bot.config.json'),
          JSON.stringify({ [configKey]: value }),
        );
        const fromConfig = await parseCliArgs(['node', 'cli'], { cwd });

        // Then
        expect(fromFlag[configKey]).toBe(value);
        expect(fromConfig[configKey]).toBe(value);
      } finally {
        rmSync(cwd, { recursive: true, force: true });
      }
    },
  );

  test.each(
    PUBLIC_OPTIONS.flatMap((option): Array<[string, keyof CliOptions]> =>
      option.kind === 'enum' && option.cliFlag && option.configKey
        ? [[option.cliFlag, option.configKey]]
        : [],
    ),
  )(
    'CLI flag and config file reject a %s value outside the contract',
    async (cliFlag, configKey) => {
      // Given
      const cwd = mkdtempSync(join(tmpdir(), 'changelog-contract-enum-'));
      const outside = 'outside-the-contract';
      try {
        // When
        const fromFlag = parseCliArgs(['node', 'cli', cliFlag, outside], {
          cwd,
        });

        // Then
        await expect(fromFlag).rejects.toThrow(cliFlag.slice('--'.length));

        // When
        writeFileSync(
          join(cwd, 'changelog-bot.config.json'),
          JSON.stringify({ [configKey]: outside }),
        );
        const fromConfig = parseCliArgs(['node', 'cli'], { cwd });

        // Then
        await expect(fromConfig).rejects.toThrow(configKey);
      } finally {
        rmSync(cwd, { recursive: true, force: true });
      }
    },
  );

  test.each(precedenceCases())(
    'CLI %s',
    async (_label, configKey, configValue, argv, expected) => {
      // Given
      const cwd = mkdtempSync(join(tmpdir(), 'changelog-contract-precedence-'));
      try {
        writeFileSync(
          join(cwd, 'changelog-bot.config.json'),
          JSON.stringify({ [configKey]: configValue }),
        );

        // When
        const options = await parseCliArgs(['node', 'cli', ...argv], { cwd });

        // Then
        expect(options[configKey]).toBe(expected);
      } finally {
        rmSync(cwd, { recursive: true, force: true });
      }
    },
  );

  test.each(DRIFT_CASES)(
    'detects drift: %s',
    (_drift, file, check, edits, expectedProblem) => {
      // Given
      const drifted = edits.reduce(
        (text, [search, replacement]) => replaceOnce(text, search, replacement),
        readRepoFile(file),
      );

      // When
      const problems = check(drifted);

      // Then
      expect(problems.join('\n')).toContain(expectedProblem);
    },
  );
});
