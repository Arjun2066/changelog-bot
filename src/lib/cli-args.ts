import yargs from 'yargs';
import { hideBin } from 'yargs/helpers';
import { z } from 'zod';
import { AUDIENCES } from '@/constants/audience.js';
import { HEADING_LINK_STYLES } from '@/constants/changelog.js';

import { CliOptionsSchema, type CliOptions } from '@/schema/cli.js';
import { PROVIDER_NAMES, PROVIDER_OPENAI } from '@/constants/provider.js';
import {
  OUTPUT_DESTINATIONS,
  type OutputDestination,
} from '@/constants/delivery.js';
import type { ProviderName } from '@/types/llm.js';
import { loadCliConfigFile } from '@/lib/config-file.js';
import { ConfigError } from '@/lib/errors.js';
import { isInstanceOf, isUndefined } from '@/utils/is.js';

const isZodError = isInstanceOf(z.ZodError);

type ParseCliArgsOptions = {
  /** Directory used to resolve config files. */
  cwd?: string;
};

function omitUndefined<T extends Record<string, unknown>>(
  value: T,
): Partial<T> {
  return Object.fromEntries(
    Object.entries(value).filter(([, fieldValue]) => !isUndefined(fieldValue)),
  ) as Partial<T>;
}

/**
 * Parse CLI arguments and normalize them with schema validation.
 * @param argv Raw argv array (typically `process.argv`).
 * @param options Optional parser dependencies for tests.
 * @returns Validated CLI options.
 */
export async function parseCliArgs(
  argv: string[],
  options: ParseCliArgsOptions = {},
): Promise<CliOptions> {
  const parsed = await yargs(hideBin(argv))
    // Force English help/messages regardless of system locale
    .locale('en')
    .option('config', { type: 'string' })
    .option('repo-path', { type: 'string' })
    .option('changelog-path', { type: 'string' })
    .option('base-branch', { type: 'string' })
    .option('provider', {
      type: 'string',
      choices: [...PROVIDER_NAMES] as unknown as readonly string[],
    })
    .option('release-tag', { type: 'string' })
    .option('release-name', { type: 'string' })
    .option('release-body', { type: 'string' })
    .option('language', { type: 'string' })
    .option('instructions', { type: 'string' })
    .option('instructions-file', { type: 'string' })
    .option('output', {
      type: 'string',
      choices: [...OUTPUT_DESTINATIONS] as unknown as readonly string[],
    })
    .option('audience', {
      type: 'string',
      choices: [...AUDIENCES],
    })
    .option('heading-link-style', {
      type: 'string',
      choices: [...HEADING_LINK_STYLES],
      describe: 'Link style for the generated version heading',
    })
    .option('full-changelog', {
      // WHY: Yargs' boolean type would silently treat "--full-changelog=typo" as false.
      coerce(value: unknown): boolean {
        if (value === true || value === 'true') return true;
        if (value === false || value === 'false') return false;
        throw new ConfigError('--full-changelog expects true or false');
      },
      describe:
        'Show the Full Changelog comparison line (use --no-full-changelog to hide it)',
    })
    .option('check', { type: 'boolean' })
    .option('dry-run', { type: 'boolean' })
    .option('dry-run-json-report', { type: 'boolean' })
    .option('fail-on-llm-error', { type: 'boolean' })
    .option('require-provider', { type: 'boolean' })
    .option('ai', { type: 'boolean' })
    .option('why', {
      type: 'boolean',
      describe: 'Optionally extract best-effort WHY notes',
    })
    .option('why-engine', {
      type: 'string',
      choices: ['llm', 'jev'] as const,
      describe: 'WHY engine (jev is experimental)',
    })
    .option('why-max-prs', { type: 'number' })
    .option('why-max-chars-per-pr', { type: 'number' })
    .option('why-confidence', {
      type: 'string',
      choices: ['low', 'medium', 'high'] as const,
    })
    .option('why-label', { type: 'string' })
    .fail((message, error) => {
      const detail = message || error?.message || 'Invalid CLI arguments';
      throw new ConfigError(`Invalid CLI arguments: ${detail}`);
    })
    .strict()
    .parse();

  const config = loadCliConfigFile(parsed.config, options.cwd);
  const cliOverrides = omitUndefined({
    repoPath: parsed['repo-path'],
    changelogPath: parsed['changelog-path'],
    baseBranch: parsed['base-branch'],
    provider: parsed.provider as ProviderName | undefined,
    releaseTag: parsed['release-tag'],
    releaseName: parsed['release-name'],
    releaseBody: parsed['release-body'],
    language: parsed.language,
    instructions: parsed.instructions,
    instructionsFile: parsed['instructions-file'],
    output: parsed.output as OutputDestination | undefined,
    audience: parsed.audience,
    headingLinkStyle: parsed['heading-link-style'],
    fullChangelog: parsed['full-changelog'],
    check: parsed.check,
    dryRun: parsed['dry-run'],
    dryRunJsonReport: parsed['dry-run-json-report'],
    failOnLlmError: parsed['fail-on-llm-error'],
    requireProvider: parsed['require-provider'],
    noAi: isUndefined(parsed.ai) ? undefined : !parsed.ai,
    why: parsed.why,
    whyEngine: parsed['why-engine'],
    whyMaxPrs: parsed['why-max-prs'],
    whyMaxCharsPerPr: parsed['why-max-chars-per-pr'],
    whyConfidence: parsed['why-confidence'],
    whyLabel: parsed['why-label'],
  });

  try {
    return CliOptionsSchema.parse({
      provider: PROVIDER_OPENAI,
      ...config,
      ...cliOverrides,
    });
  } catch (error) {
    if (isZodError(error)) {
      throw new ConfigError(`Invalid CLI options: ${z.prettifyError(error)}`);
    }
    throw error;
  }
}
