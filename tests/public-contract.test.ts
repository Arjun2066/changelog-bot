import {
  chmodSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { describe, expect, test } from '@jest/globals';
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
