import { z } from 'zod';
import {
  DEFAULT_BASE_BRANCH,
  DEFAULT_CHANGELOG_FILE,
} from '@/constants/git.js';
import { PROVIDER_NAMES } from '@/constants/provider.js';
import {
  DEFAULT_OUTPUT_DESTINATION,
  OUTPUT_DESTINATIONS,
} from '@/constants/delivery.js';
import {
  DEFAULT_WHY_CONFIDENCE,
  DEFAULT_WHY_LABEL,
  DEFAULT_WHY_MAX_CHARS_PER_PR,
  DEFAULT_WHY_MAX_PRS,
} from '@/constants/why.js';
import { AUDIENCES, DEFAULT_AUDIENCE } from '@/constants/audience.js';
import {
  DEFAULT_FULL_CHANGELOG,
  DEFAULT_HEADING_LINK_STYLE,
  HEADING_LINK_STYLES,
} from '@/constants/changelog.js';
/**
 * Runtime validation for CLI options after yargs parsing.
 * WHY: Ensures consistent shapes and supported values across the app.
 */
export const CliOptionsSchema = z
  .object({
    repoPath: z.string().default('.'),
    changelogPath: z.string().default(DEFAULT_CHANGELOG_FILE),
    baseBranch: z.string().default(DEFAULT_BASE_BRANCH),
    provider: z.enum(PROVIDER_NAMES),
    releaseTag: z.string().optional(),
    releaseName: z.string().optional(),
    releaseBody: z.string().default(''),
    language: z.string().min(1).default('en'),
    instructions: z.string().optional(),
    instructionsFile: z.string().optional(),
    output: z.enum(OUTPUT_DESTINATIONS).default(DEFAULT_OUTPUT_DESTINATION),
    audience: z.enum(AUDIENCES).default(DEFAULT_AUDIENCE),
    headingLinkStyle: z
      .enum(HEADING_LINK_STYLES)
      .default(DEFAULT_HEADING_LINK_STYLE),
    fullChangelog: z.boolean().default(DEFAULT_FULL_CHANGELOG),
    check: z.boolean().default(false),
    dryRun: z.boolean().default(false),
    dryRunJsonReport: z.boolean().default(false),
    failOnLlmError: z.boolean().default(false),
    requireProvider: z.boolean().default(false),
    noAi: z.boolean().default(false),
    why: z.boolean().default(false),
    whyEngine: z.enum(['llm', 'jev']).default('llm'),
    whyMaxPrs: z.number().int().nonnegative().default(DEFAULT_WHY_MAX_PRS),
    whyMaxCharsPerPr: z
      .number()
      .int()
      .positive()
      .default(DEFAULT_WHY_MAX_CHARS_PER_PR),
    whyConfidence: z
      .enum(['low', 'medium', 'high'])
      .default(DEFAULT_WHY_CONFIDENCE),
    whyLabel: z.string().min(1).default(DEFAULT_WHY_LABEL),
  })
  .superRefine((options, context) => {
    if (options.noAi && options.requireProvider) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['noAi'],
        message: '--no-ai cannot be combined with --require-provider',
      });
    }
    if (
      (options.dryRun || options.dryRunJsonReport) &&
      options.output !== 'pull-request'
    ) {
      const conflictingOption = options.dryRun
        ? '--dry-run'
        : '--dry-run-json-report';
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: [options.dryRun ? 'dryRun' : 'dryRunJsonReport'],
        message: `${conflictingOption} cannot be combined with --output ${options.output}`,
      });
    }
    if (options.check) {
      // WHY: Check mode only compares and never delivers, so a dry run or a
      // non-default destination would be silently ignored instead of honored.
      const conflictingOption = options.dryRun
        ? '--dry-run'
        : options.dryRunJsonReport
          ? '--dry-run-json-report'
          : options.output !== DEFAULT_OUTPUT_DESTINATION
            ? `--output ${options.output}`
            : undefined;

      if (conflictingOption) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['check'],
          message: `--check cannot be combined with ${conflictingOption}`,
        });
      }
    }
  });

export type CliOptions = z.infer<typeof CliOptionsSchema>;
