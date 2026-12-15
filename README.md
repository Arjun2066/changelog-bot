<h1 align="center">
  <img src="https://raw.githubusercontent.com/necoz-oss/changelog-bot/main/public/ChangelogBot_logo02.png" alt="changelog-bot type logo" width="360" />
</h1>

<p align="center">
    <img src="https://raw.githubusercontent.com/necoz-oss/changelog-bot/main/public/ChangelogBot_image.png" width="600px" align="center" alt="changelog-bot logo" />
</p>

Releases should feel exciting, not tedious.

`@nyaomaru/changelog-bot` 🤖 turns your Git history and release notes into a polished changelog entry (and optional PR) in a single run. Drop it into CI, run it locally, or hand it to your release captain—either way, you ship with a crisp changelog and zero copy-paste fatigue.

The GitHub repository is [necoz-oss/changelog-bot](https://github.com/necoz-oss/changelog-bot). The npm package name is still `@nyaomaru/changelog-bot`. In workflows, use `necoz-oss/changelog-bot`. GitHub Actions does not follow repository redirects for actions or reusable workflows, so keep `uses:` on the new owner. Web and git URLs for `nyaomaru/changelog-bot` still redirect.

## Why changelog-bot?

- **Automated storytelling:** Combines commit history, PR titles, and release notes to produce human-ready changelog sections.
- **LLM superpowers (optional):** Connect OpenAI or Anthropic for tone-aware summaries or skip API keys entirely and rely on a robust heuristic fallback.
- **PR-ready output:** Can open a pull request with updated changelog, compare links, and release notes already wired up.
- **Safe defaults:** Detects duplicate versions, keeps compare links current, and won’t fail a release if AI is down.
- **CI-native:** Works as a GitHub Action, reusable workflow, or plain CLI—no fragile scripting required.

> [!IMPORTANT]
> This project is still in the `v0.x` series (pre-`v1.0.0`).
> Interfaces and behaviors may change without notice until `v1.0.0`.
> If you plan to integrate it into production workflows, please pin the exact version to avoid unexpected breaking changes.

## Quick start

Run the published CLI right away—no local tooling prep required.

Requires Node.js 22.23.4+, 24.22.1+, or 26.12.1+; Node.js 24.22.1 or later in
the 24.x LTS line is recommended.

```sh
pnpm dlx @nyaomaru/changelog-bot --help
```

Prefer to keep it on hand? Add it to your dev dependencies and call it from your scripts (or directly via `pnpm exec`):

```sh
pnpm add -D @nyaomaru/changelog-bot
pnpm exec changelog-bot --help
```

Using it in CI? The example below is a read-only dry run. For release, manual, and diagnostic workflows, jump to [GitHub Actions integration](#github-actions-integration).

### Try it in GitHub Actions without an AI key

Copy this workflow to `.github/workflows/changelog-preview.yml`, then run it from the Actions tab. It needs no provider key and makes no repository changes.

```yaml
name: Preview CHANGELOG

on:
  workflow_dispatch:

permissions:
  contents: read

jobs:
  changelog:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0

      - uses: necoz-oss/changelog-bot@v0
        with:
          release-tag: HEAD
          release-name: 0.5.0-preview
          npm-version: 0.13.1
          no-ai: 'true'
          dry-run: 'true'
```

The job log shows the proposed changelog. `dry-run: 'true'` writes no file, pushes no branch, and opens no PR. `no-ai: 'true'` skips provider calls on purpose, even when a key exists, so the output is deterministic.

The example pins `npm-version` to `0.13.1` because the Action's `latest` default can select a newer major CLI. Update that pin when you upgrade the Action.

If you leave out `no-ai` and the selected provider key is missing, the run still produces deterministic output. The fallback reason is reported, and a published PR body notes it. Use `require-provider: 'true'` to fail instead, or `fail-on-llm-error: 'true'` to fail when a provider call fails. See [Fallback behavior](#fallback-behavior-when-ai-is-unavailable) for the full matrix.

To publish instead of preview, remove `dry-run` and pick a destination with `output`. Add a provider key and leave out `no-ai` if you want AI generation.

- `pull-request` (default) opens a PR and needs `contents: write`, `pull-requests: write`, and a `GITHUB_TOKEN` in the step `env`.
- `file` writes `CHANGELOG.md` in the runner workspace. Add `contents: write` only if a later step commits it.
- `stdout` exposes the new section as the `release-notes` action output and needs no write permission.

`dry-run` is a preview, not a destination. It cannot be combined with `output: file` or `output: stdout`.

### Options

| Option                   | Description                                              | Default                                |
| ------------------------ | -------------------------------------------------------- | -------------------------------------- |
| `--repo-path`            | Path to repository root                                  | `.`                                    |
| `--config`               | Path to JSON config file                                 | `changelog-bot.config.json` if present |
| `--changelog-path`       | Path to CHANGELOG file                                   | `CHANGELOG.md`                         |
| `--base-branch`          | Base branch for PR                                       | `main`                                 |
| `--provider`             | LLM provider (`openai`, `anthropic`, `gemini`, or `xai`) | `openai`                               |
| `--release-tag`          | Git ref (tag or HEAD) to generate release for            | latest tag or HEAD                     |
| `--release-name`         | Display name for version (without `v`)                   | derived from tag                       |
| `--release-body`         | Additional release notes body                            | `""`                                   |
| `--language`             | Language for generated changelog prose                   | `en`                                   |
| `--audience`             | Controls generated changelog content: `all` or `user`    | `all`                                  |
| `--instructions`         | Additional changelog writing/grouping instructions       | unset                                  |
| `--instructions-file`    | Path to a file with additional instructions              | unset                                  |
| `--output`               | Delivery destination (`pull-request`, `file`, `stdout`)  | `pull-request`                         |
| `--heading-link-style`   | Version heading style (`reference`, `inline`, `plain`)   | `reference`                            |
| `--no-full-changelog`    | Hide the generated Full Changelog line                   | Full Changelog shown                   |
| `--check`                | Fail when the CHANGELOG differs from generated content   | `false`                                |
| `--dry-run`              | Print updated CHANGELOG to stdout, don’t write file      | `false`                                |
| `--dry-run-json-report`  | Print dry-run provider diagnostics as JSON               | `false`                                |
| `--fail-on-llm-error`    | Fail instead of falling back when provider calls fail    | `false`                                |
| `--require-provider`     | Fail when the selected provider API key is missing       | `false`                                |
| `--no-ai`                | Skip all provider calls and use deterministic output     | `false`                                |
| `--why`                  | Extract best-effort WHY notes from PR and issue evidence | `false`                                |
| `--why-engine`           | WHY engine (`llm` or experimental `jev`)                 | `llm`                                  |
| `--why-max-prs`          | Maximum PRs to inspect for WHY extraction                | `30`                                   |
| `--why-max-chars-per-pr` | Maximum candidate characters sent per PR                 | `800`                                  |
| `--why-confidence`       | Minimum WHY confidence (`low`, `medium`, `high`)         | `medium`                               |
| `--why-label`            | Label rendered before WHY notes                          | `Why`                                  |

## Examples

### Choose a Changelog audience

Use `--audience` to control which categories appear in the generated changelog.

```
# Generate a user-facing changelog

pnpm dlx @nyaomaru/changelog-bot \
  --release-tag HEAD \
  --release-name 1.2.3 \
  --audience user \
  --dry-run
```

The available audiences are:

| Audience          | Included Categories                                                |
| :---------------- | :----------------------------------------------------------------- |
| **All (Default)** | All existing categories, including Docs, Test, Chore, and Reverted |
| **User**          | Breaking Changes, Added, Fixed, and Changed                        |

The `user` audience excludes maintenance-oriented entries such as documentation, tests, chores, and reverted changes. Additional release-note sections are not affected.

When the `user` audience leaves out every change in the range, the run says how many it left out instead of reporting that no changes were found, for example `No user-facing changes found in release range (v1.2.3): 3 changes were left out by --audience user`. Run with `--audience all` to see them.

Audience filtering does not change the output destination. Use `--output` independently to choose between a pull request, a local file, or stdout.

### Dry-run for latest release

```
pnpm dlx @nyaomaru/changelog-bot \
  --release-tag HEAD \
  --release-name 0.1.0-dev \
  --changelog-path CHANGELOG.md \
  --provider openai \
  --dry-run
```

Dry-runs print provider diagnostics before the generated changelog so you can
confirm whether an LLM request was used or the run fell back. Add
`--dry-run-json-report` to print that diagnostics block as JSON with `provider`,
`model`, `aiUsed`, `fallbackReasons`, and prompt customization diagnostics.

Use `--check` in CI to verify that the committed changelog matches what the CLI
would generate. It writes no file, creates no branch or pull request, exits `0`
when the changelog is current, and exits non-zero with a diff when it is missing
or out of date. The diff preview lists only added and removed lines. Because it
never writes or delivers anything, `--check` cannot be combined with
`--dry-run`, `--dry-run-json-report`, or `--output file|stdout`; those
combinations exit with a usage error instead of being ignored.
In the composite Action and the reusable workflow, set `check: 'true'` to run
the same drift check.

**Regenerating an existing release**

Handwritten entries under `## [Unreleased]` move into the new release section
the first time it is generated. Running again for a version that already has a
section only succeeds when the regenerated content is equivalent; generated
compare links, `Full Changelog` lines, line endings, and blank lines around the
section are ignored, while internal blank lines and trailing spaces must match.
A version with more than one section is always a conflict. If the content
differs, for example because the section holds entries moved from Unreleased,
manual edits, new commits, or AI-generated wording that changed between runs,
the run fails with a conflict (exit code `65`) and leaves the changelog
unchanged, instead of overwriting the section. With `--check`, this is reported
as a conflict, separate from ordinary drift, and `--dry-run` reports it too.
`--output stdout` never writes the changelog, so it still prints the release
section. To regenerate such a release, update or remove its section first.

**Output destinations**

<u>Write to a local CHANGELOG.md file:
</u>

```
pnpm dlx @nyaomaru/changelog-bot \
  --release-tag HEAD \
  --release-name 0.1.0-dev \
  --changelog-path CHANGELOG.md \
  --output file
```

<u>
Print release notes to stdout:
</u>

```
pnpm dlx @nyaomaru/changelog-bot \
  --release-tag HEAD \
  --release-name 0.1.0-dev \
  --output stdout > release-notes.md

```

For a practical walkthrough of the available output destinations, plus a
side-by-side comparison of `pull-request`, `file`, `stdout`, `--dry-run`, and
`--check`, see [Choosing an output destination](OUTPUT_DESTINATIONS.md).

### Customize release comparison links

`--heading-link-style reference` produces a heading such as `## [v1.2.3]`
and a matching Markdown reference definition. `inline` puts the comparison
link directly in the heading, and `plain` produces `## v1.2.3`. Use
`--no-full-changelog` to hide the separate **Full Changelog** line, or
`--full-changelog` to show it. The defaults are `reference` and `true`.

For a clickable heading with no comparison footer, add a local `package.json`
script and run it with your release tag or name:

```json
{
  "scripts": {
    "changelog": "changelog-bot --no-ai --output file --heading-link-style inline --no-full-changelog"
  }
}
```

Use `--heading-link-style plain --full-changelog` for a plain heading with a
visible comparison link below the release notes.

The settings apply to the generated release in file, stdout, pull-request,
dry-run, and check modes. Rerunning the same release can refresh its heading and
generated links when its content still matches. A hand-edited entry or a custom
heading link can trigger a regeneration conflict. Existing unrelated link
definitions and version references still used by release notes are preserved.
If a custom definition already uses the version's label, use `inline` or
`plain` to avoid a reference-label conflict.

### Generate changelog for a tagged release

For a local pre-tag preview, run with `--release-tag HEAD --release-name x.y.z
--dry-run`. The version link uses a matching local version tag if it points to
HEAD; otherwise it uses the captured commit SHA. Push that commit to GitHub
before expecting the SHA comparison URL to work. A tag pointing at another
commit is never substituted. The Unreleased comparison continues to end at HEAD.

After creating and pushing the release tag, generate with that tag explicitly:

```sh
pnpm dlx @nyaomaru/changelog-bot \
 --release-tag vx.y.z \
 --release-name x.y.z \
 --changelog-path CHANGELOG.md \
 --provider openai
```

### Run without AI keys (fallback)

If the selected provider API key is not set, the CLI skips model calls and builds a heuristic section from git logs (or uses GitHub Release Notes when provided). The PR body includes a note with the fallback reason, so everyone knows the run was deterministic. Use `--require-provider` to fail instead when the key is missing, `--fail-on-llm-error` to fail on provider API/schema failures, or `--no-ai` to skip provider calls intentionally.

```sh
# No AI keys in env
pnpm dlx @nyaomaru/changelog-bot --release-tag HEAD --release-name 1.2.3
```

Example PR body suffix:

```
Note: Generated without LLM. Reason: Missing API key for provider: openai.
```

### Extract WHY notes from PR and issue evidence

WHY extraction is off by default because it reads PR descriptions and makes an
extra provider call. Enable it when you want each high-signal changelog item to
include a short reason for the change:

```sh
pnpm dlx @nyaomaru/changelog-bot \
  --release-tag HEAD \
  --release-name 1.2.3 \
  --why \
  --why-label Reason
```

WHY notes are only considered for `Added`, `Changed`, `Fixed`, and `Breaking`
items. Other categories are excluded; bot authors and dependency-update titles
are also filtered by heuristics. Local trust and provider confidence gates
reject low-scoring results. The provider is asked
to omit unclear reasons. With `--fail-on-llm-error`, provider failures fail the
run; otherwise the main changelog still proceeds and WHY extraction is skipped
with a diagnostic reason.

WHY is best-effort enrichment: the default `llm` engine is asked to use only
explicit, relevant evidence and omit ambiguous, conflicting, unrelated, or
implementation-only material. Its confidence and relevance judgments are
probabilistic; local checks cannot verify that a paraphrase is supported, and
incorrect notes remain possible. Review generated notes before publishing.
No speculative fallback note is created when extraction is skipped or fails.
When no candidate survives local preprocessing, or a provider result fails
identity, trust, confidence, or length checks, that result is omitted.

Within a run, closing references and eligible same-repository issue URLs can
provide up to two linked issues. Candidate ordering favors explicit PR rationale,
then linked issues, then general PR text; this is a budget priority, not a
guaranteed resolution of contradictory sources. The provider must omit a reason
when conflicts leave it uncertain. Source origins are tracked locally for
scoring, but candidate text sent to the model is not individually attributed
(except issue titles); provenance is not persisted. Bot-authored PRs and
linked issues are excluded using author-name heuristics, as are dependency
update PRs; these checks do not establish authorship or factual accuracy.

Candidates are cleaned and deduplicated, with a 20,000-character body scan,
240-character body-line limit, configurable per-PR budget (800 by default), and
12,000-character total budget. Lines that do not fit are omitted, so context
can be missing and valid reasons can be lost. Provider notes longer than 180
characters after normalization are omitted. Local scoring uses retained section structure and candidate markers, plus an issue-reference
signal from the body, with a score of 5 needed for a provider call
and 7 to render. Provider confidence must meet `--why-confidence` (medium by
default); non-ASCII text without a strong recognized section requires high
confidence. These heuristics are not independent proof of relevance or truth.

`--why-engine` selects an engine only when `--why` is enabled. `--no-ai` skips
WHY for either engine. A missing WHY-engine key skips enrichment with a
diagnostic even in `--fail-on-llm-error` mode; `--require-provider` separately
requires the main provider key. Provider call or schema errors fail in strict
mode and otherwise leave the deterministic release usable without WHY notes.
Unavailable GitHub metadata also causes affected evidence to be skipped.

The preprocessor recognizes common reason/context section headings in English,
Spanish, French, German, Portuguese, Italian, Dutch, Japanese, Chinese, Korean,
and Russian. This is a heading-alias list, not a hard language limit: compact PR
descriptions in other languages can still reach provider judgment. The provider
is instructed to omit unclear evidence rather than guess. A `Description`
section can also supply WHY evidence when its prose explicitly marks the reason,
for example with `WHY:`, `because`, or `in order to`.

### Experiment with TypeSafe Jev for WHY selection

Jev is an opt-in WHY-only engine; it is not a `--provider` value and does not
generate the changelog itself. It independently evaluates whether each supplied
PR-description candidate explicitly states a reason and whether that reason
applies to the changelog change, then renders the strongest accepted source text
without paraphrasing it. Selection does not guarantee that the source text is
relevant or factually correct.

```sh
export TYPESAFE_API_KEY=ts-xxxx
pnpm dlx @nyaomaru/changelog-bot \
  --release-tag HEAD \
  --release-name 1.2.3 \
  --why \
  --why-engine jev \
  --dry-run
```

`TYPESAFE_MODEL` optionally overrides the default `jev-latest`. The engine
retries TypeSafe's retryable `429` and `529` responses with local exponential
backoff, honoring server retry hints up to 30 seconds. Each request also times
out after 30 seconds.
`--no-ai` still disables this experimental path, and missing TypeSafe credentials
skip WHY extraction with a diagnostic reason.

The composite Action accepts `why-engine: jev`; the reusable workflow accepts
`why_engine: jev`. Pass `TYPESAFE_API_KEY` through the Action step environment
or reusable-workflow secret respectively.

Jev accepts a candidate only when both its explicit-rationale probability and
its change-relevance probability are at least `0.50`. It maps the lower of those
two probabilities to `low` at `0.50` or greater, `medium` at `0.60` or greater
(the default), and `high` at `0.80` or greater. These experimental thresholds
may change as the evaluation corpus grows.

### Evaluate real-repository changelog correctness

`pnpm eval:real-repo` runs the pinned public-repository fixtures under
`evaluations/real-repo/` with `--no-ai` dry runs. It scores missing changes,
duplicates, source links, version rendering, audience filtering, Markdown
structure, and semantic classification separately (`PASS` / `FAIL` /
`NOT_EVALUATED`). See `evaluations/real-repo/README.md` and `BASELINE.md`.
This is the Issue #406 accuracy baseline; it is not a substitute for unit
coverage and does not close the full v1 evaluation checklist.

### Evaluate Jev WHY selection

`pnpm eval:why` runs the labeled WHY corpus through Jev and one existing LLM
provider, then prints precision, recall, F1, source-candidate preservation,
per-case selections, latency, failures, and API-reported token usage as JSON.
Preservation measures
whether an engine returned the original candidate verbatim; it is diagnostic for
Jev and not a quality comparison with LLM-generated paraphrases. Set
`TYPESAFE_API_KEY` and the selected provider key; `WHY_EVALUATION_PROVIDER`
optionally selects `openai`, `anthropic`, or `gemini` and defaults to `openai`.

Token usage supports cost comparison against each provider's current billing
rate. The runner deliberately does not estimate currency because model prices
and account contracts can differ.

For Jev, the report also includes Brier score, mean probability for labeled
positive and negative candidates, and the precision / recall / F1 trade-off at
the experimental `0.50`, `0.60`, and `0.80` thresholds. A case may label more
than one candidate as acceptable when each is valid source evidence.

The corpus includes repository PR material and boundary fixtures, including an
explicit but unrelated rationale. It is intended to guide threshold and
relevance changes; it does not claim that either engine is production-ready.

### Force a specific model (example: gpt-4o-mini)

```sh
export OPENAI_MODEL=gpt-4o-mini
export OPENAI_API_KEY=sk-xxxx
pnpm dlx @nyaomaru/changelog-bot --release-tag HEAD --release-name 1.0.0 --dry-run
```

### Customize generated changelog style

```sh
pnpm dlx @nyaomaru/changelog-bot \
  --release-tag HEAD \
  --release-name 1.0.0 \
  --language ja \
  --instructions-file .github/changelog-instructions.md \
  --dry-run
```

Custom instructions are additive: the bot still enforces its JSON schema,
deduplication, and factuality rules.

Instruction files are read as UTF-8. Inline and file instructions are combined
with a blank line between them, then capped at 16,000 characters. Empty
instruction files and unreadable instruction files are ignored. Dry-run
diagnostics report whether prompt customization was requested, resolved, and
actually applied. Customization only affects provider full generation; with
`--no-ai`, missing provider keys, or provider generation fallback, the
deterministic release-note/fallback output is produced without applying the
custom instructions.

### Use a config file

Create `changelog-bot.config.json` in the directory where you run the CLI:

```json
{
  "provider": "gemini",
  "language": "nl",
  "audience": "user",
  "headingLinkStyle": "inline",
  "fullChangelog": false,
  "instructionsFile": ".github/changelog-instructions.md"
}
```

Then run normally:

```sh
pnpm dlx @nyaomaru/changelog-bot --release-tag HEAD --release-name 1.0.0
```

CLI flags override config file values. To use a different file:

```sh
pnpm dlx @nyaomaru/changelog-bot --config .github/changelog-bot.json --dry-run
```

Config files use camelCase keys matching the CLI options:
`repoPath`, `changelogPath`, `baseBranch`, `provider`, `releaseTag`,
`releaseName`, `releaseBody`, `language`, `audience`, `headingLinkStyle`,
`fullChangelog`, `instructions`,
`instructionsFile`, `dryRun`, `dryRunJsonReport`, `failOnLlmError`,
`requireProvider`, `noAi`, `why`, `whyEngine`, `whyMaxPrs`, `whyMaxCharsPerPr`,
`whyConfidence`, and `whyLabel`. Unknown keys are rejected so typos fail fast.

#### Editor autocompletion with JSON Schema

A JSON Schema for the config file is published with the package. Add a
`$schema` key to get autocompletion, hover docs, and validation in VS Code,
WebStorm, Cursor, and other JSON-aware editors:

```json
{
  "$schema": "./node_modules/@nyaomaru/changelog-bot/public/config.schema.json",
  "provider": "anthropic"
}
```

You can also point at the copy on GitHub:
`https://raw.githubusercontent.com/necoz-oss/changelog-bot/main/public/config.schema.json`.
The `$schema` key is accepted and ignored by the CLI. Contributors can
regenerate the schema after changing the config shape with
`pnpm generate:schema`.

### From source (local checkout)

Working in a clone? Follow the steps in [Local development setup](#local-development-setup) to install dependencies and run the CLI directly.

## Configuration

Bring your own keys and tokens as needed—`changelog-bot` only asks for what it truly uses.

- Environment variables:
  - `GITHUB_TOKEN` (required for PR creation; not required for `--dry-run`)
  - Or GitHub App auth (recommended for branding and least-privilege):
    - `CHANGELOG_BOT_APP_ID` and `CHANGELOG_BOT_APP_PRIVATE_KEY` (required)
    - `CHANGELOG_BOT_APP_INSTALLATION_ID` (optional; auto-detected per repo)
    - `CHANGELOG_BOT_API_BASE` (optional; GHES, e.g., `https://ghe.example.com/api/v3`)
  - `OPENAI_API_KEY` (optional)
  - `ANTHROPIC_API_KEY` (optional)
  - `GEMINI_API_KEY` (optional)
  - `XAI_API_KEY` (optional)
  - `TYPESAFE_API_KEY` (optional; required only with `--why-engine jev`)
  - `REPO_FULL_NAME` (optional, `owner/repo`; used for link resolution)
  - `GITHUB_REPOSITORY` (fallback for `REPO_FULL_NAME`; when neither is set, the CLI reads the `origin` remote, see [Repository identity](#repository-identity))
  - `GITHUB_API_BASE` (fallback for `CHANGELOG_BOT_API_BASE`)
  - `OPENAI_MODEL` (optional; defaults to `gpt-4o-mini`)
  - `ANTHROPIC_MODEL` (optional; defaults to `claude-3-5-sonnet-20240620`)
  - `GEMINI_MODEL` (optional; defaults to `gemini-3.5-flash`)
  - `XAI_MODEL` (optional; defaults to `grok-4.7`)
  - `TYPESAFE_MODEL` (optional; defaults to `jev-latest`)

### Repository identity

Compare links and pull requests need the repository as `owner/repo`. The CLI
uses the first of these that is set:

1. `REPO_FULL_NAME`
2. `GITHUB_REPOSITORY`, which GitHub Actions always sets (the composite action
   also passes `REPO_FULL_NAME`)
3. The `origin` remote of `--repo-path` (default `.`)

A set value is used as written, so an invalid one such as
`REPO_FULL_NAME=invalid` fails instead of being replaced by the remote. An empty
value counts as unset.

The remote is read with `git remote get-url --all origin`, which reads only the
local Git configuration (`url.<base>.insteadOf` rewrites included). Nothing is
fetched, the Git configuration is not changed, and credentials in the URL are
never printed or used: GitHub authentication still comes only from
`GITHUB_TOKEN` or the GitHub App variables.

| Remote form | Example                               |
| ----------- | ------------------------------------- |
| HTTPS       | `https://github.com/OWNER/REPO.git`   |
| SSH         | `ssh://git@github.com/OWNER/REPO.git` |
| SCP-style   | `git@github.com:OWNER/REPO.git`       |

The `.git` suffix and a trailing slash are optional. The host must belong to the
GitHub API the CLI uses:

- `github.com`, or `ssh.github.com` (GitHub's SSH over port 443), with the default API.
- GitHub Enterprise Server: the host of `CHANGELOG_BOT_API_BASE` or `GITHUB_API_BASE`, so `https://ghe.example.com/api/v3` accepts remotes on `ghe.example.com`.
- GHE.com: the API host without `api.`, so `https://api.acme.ghe.com` accepts remotes on `acme.ghe.com`.

On GitHub Enterprise this only decides which repository is used; compare links
are built the same way as when `REPO_FULL_NAME` is set.

Other hosts, local paths, `file://` URLs, extra path segments and SSH host
aliases from `~/.ssh/config` are not read as GitHub repositories, and every URL
of `origin` must name the same repository. In a fork clone, `origin` is your
fork, the same remote `--output pull-request` pushes to; set `REPO_FULL_NAME`
to target another repository. When no source gives a repository, the CLI exits
with code `64` and says why, without printing the remote URL.

npm and pnpm scripts inherit the variable from the shell that runs them, so a
`package.json` script such as
`"changelog": "changelog-bot --no-ai --output file --release-tag HEAD --release-name 1.2.0"`
needs no change:

```sh
# bash or zsh
REPO_FULL_NAME=owner/repo npm run changelog
```

```powershell
# PowerShell
$env:REPO_FULL_NAME = "owner/repo"; npm run changelog
```

```bat
:: cmd
set REPO_FULL_NAME=owner/repo
npm run changelog
```

### Fallback behavior (when AI is unavailable)

By default, changelog-bot prefers a completed changelog over a hard failure. Use
the strict flags below when CI should fail instead of producing deterministic
fallback output.

| Condition                                | Default behavior                                                                                                                                                               | Strict behavior                                                               |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------- |
| `--no-ai` is set                         | Skip provider generation, title classification, and WHY extraction. Use GitHub Release Notes or heuristic output.                                                              | Cannot be combined with `--require-provider`.                                 |
| Selected provider key is missing         | Continue with GitHub Release Notes or heuristic output.                                                                                                                        | `--require-provider` fails before generation.                                 |
| Provider generation fails                | Retry once with truncated inputs, then continue with heuristic output.                                                                                                         | `--fail-on-llm-error` fails the run.                                          |
| Release Notes title classification fails | Use deterministic category fallback.                                                                                                                                           | `--fail-on-llm-error` fails the run.                                          |
| WHY extraction provider call fails       | Continue without WHY notes and report the reason.                                                                                                                              | `--fail-on-llm-error` fails the run.                                          |
| GitHub metadata enrichment fails         | Continue with available local git data.                                                                                                                                        | No v1 strict flag; provide GitHub auth and `fetch-depth: 0` for best results. |
| GitHub Release Notes are available       | Use them as the source of truth. If language or custom instructions require provider generation and a provider key exists, full generation may use the release notes as input. | `--fail-on-llm-error` only affects provider/API/schema failures.              |
| Prompt customization cannot be applied   | Continue and report `applied=false` with the reason in dry-run diagnostics.                                                                                                    | No failure mode in v1.                                                        |

When AI is not used for changelog generation, the PR body is annotated with
“Generated without LLM. Reason: …”. Title classification uses the provider when
available; without keys, titles fall back to deterministic local categories.

Provider HTTP errors report the operation, HTTP status when available, and a
failure category. CLI logs, dry-run reports, and PR fallback notes omit raw
request and error-response content. GitHub rate-limit detection uses typed
headers and, when needed, samples up to 4 KiB of a 403 or 429 response for a
rate-limit marker or numeric retry hint. The sample is discarded.

Each provider request (OpenAI, Anthropic, Gemini, xAI) is bounded. One attempt
may take at most 60 seconds, including reading the response body. A failed
connection or a `408`, `429`, `500`, `502`, `503`, `504` or `529` response is
retried once, after the server's `Retry-After` when it is at most 10 seconds,
otherwise after an exponential backoff with jitter. A longer `Retry-After`
fails at once so the fallback above runs. Timeouts, other `4xx` responses and
unparseable responses are never resent, since the provider may already have
billed the request. One generation, including its retry with truncated input,
shares a single 130-second budget, so the fallback starts within about 130
seconds however the provider fails. GitHub requests are not retried this way.

### Exit codes

Codes `64` and `65` follow the common POSIX `sysexits` convention
(`EX_USAGE`, `EX_DATAERR`). Codes `66` and `67` stay in the same reserved range
for changelog-bot-specific provider and schema failures. Code `1` is kept for
unexpected errors that are not yet classified.

| Code | Meaning                   | Typical cause                                                                                          |
| ---- | ------------------------- | ------------------------------------------------------------------------------------------------------ |
| `0`  | Success                   | Changelog was generated, dry-run completed, or `--check` found no drift.                               |
| `1`  | Unexpected error          | Unclassified runtime failure.                                                                          |
| `64` | Usage/configuration error | Invalid CLI/config values, missing repo identity, or missing GitHub auth.                              |
| `65` | Repository/data error     | Invalid repository state, Git data needed for generation, `--check` drift, or a regeneration conflict. |
| `66` | Provider failure          | LLM generation/classification/WHY extraction failed in strict mode.                                    |
| `67` | Output validation failure | Provider output did not match the expected schema after retry.                                         |

The CLI prints the actionable error message to stderr before exiting. Use
`--dry-run` to preview without requiring GitHub write authentication, or provide
`GITHUB_TOKEN` / GitHub App credentials before creating a PR.

## GitHub Actions integration

The published composite action installs the CLI with `pnpm dlx` and forwards
action inputs to CLI flags. The caller must check out the repository first,
preferably with `fetch-depth: 0` so tag and history lookups work. Pin `uses:` to
a tag or commit for repeatable CI.

### Repository move

GitHub Actions does not follow repository redirects for actions or reusable
workflows. A web or git redirect from `nyaomaru/changelog-bot` does not make an
old `uses:` line work. The npm package remains `@nyaomaru/changelog-bot`.

After this change is merged:

1. Point composite Actions at `necoz-oss/changelog-bot@v0`, or at a specific tag such as `necoz-oss/changelog-bot@v0.11.0`. Those existing tags install `@nyaomaru/changelog-bot` and do not name the old owner in `action.yml`.
2. Point reusable workflows at `necoz-oss/changelog-bot/.github/workflows/changelog.yaml@main`. On `main`, that workflow calls `necoz-oss/changelog-bot@v0`.
3. Do not pin the reusable workflow to the current `v0` tag or to `v0.11.0`. Those tags still contain `uses: nyaomaru/changelog-bot@v0`, and Actions will not redirect it. Merging does not rewrite existing tags.
4. The next published `v0.x.x` release moves the floating `v0` tag to that release commit. `v1.x.x` releases leave `v0` where it is. Until that `v0.x.x` release exists, keep reusable-workflow callers on `@main`.

### Release published workflow

```yaml
name: Update Changelog

on:
  release:
    types: [published]

jobs:
  changelog:
    runs-on: ubuntu-latest
    permissions:
      contents: write
      pull-requests: write
      # issues: write # optional, applies labels
    steps:
      - uses: actions/checkout@v4
        with: { fetch-depth: 0 }

      - uses: necoz-oss/changelog-bot@v0
        with:
          changelog-path: CHANGELOG.md
          base-branch: main
          provider: openai
          release-tag: ${{ github.event.release.tag_name }}
          release-name: ${{ github.event.release.tag_name }}
          release-body: ${{ github.event.release.body }}
          # npm-version: 0.5.x
          # minimum-package-age-days: '2'
        env:
          OPENAI_API_KEY: ${{ secrets.OPENAI_API_KEY }}
          GITHUB_TOKEN: ${{ secrets.GITHUB_TOKEN }}
```

`published` is the safest default for GitHub UI release flows because it also
runs when a draft release is published. Use `types: [created]` only when your
process creates non-draft releases directly and you want the changelog PR opened
before publication.

### Manual dispatch workflow

```yaml
name: Update Changelog Manually

on:
  workflow_dispatch:
    inputs:
      release_tag:
        description: Git ref or tag to generate from
        required: true
        default: HEAD
      release_name:
        description: Version label without the v prefix
        required: true
      dry_run:
        description: Print output without writing or opening a PR
        required: true
        default: 'true'

jobs:
  changelog:
    runs-on: ubuntu-latest
    permissions:
      contents: write
      pull-requests: write
      # issues: write # optional, applies labels
    steps:
      - uses: actions/checkout@v4
        with: { fetch-depth: 0 }

      - uses: necoz-oss/changelog-bot@v0
        with:
          changelog-path: CHANGELOG.md
          base-branch: main
          provider: openai
          release-tag: ${{ inputs.release_tag }}
          release-name: ${{ inputs.release_name }}
          dry-run: ${{ inputs.dry_run }}
          dry-run-json-report: 'true'
        env:
          OPENAI_API_KEY: ${{ secrets.OPENAI_API_KEY }}
          GITHUB_TOKEN: ${{ secrets.GITHUB_TOKEN }}
```

### Dry-run only workflow

```yaml
name: Preview Changelog

on:
  workflow_dispatch:

jobs:
  changelog:
    runs-on: ubuntu-latest
    permissions:
      contents: read
      pull-requests: read
    steps:
      - uses: actions/checkout@v4
        with: { fetch-depth: 0 }

      - uses: necoz-oss/changelog-bot@v0
        with:
          release-tag: HEAD
          release-name: 0.5.0-preview
          dry-run: 'true'
          dry-run-json-report: 'true'
          heading-link-style: inline
          full-changelog: 'false'
          no-ai: 'true'
```

Dry-runs do not write `CHANGELOG.md`, push a branch, or create a PR. They do
not need `GITHUB_TOKEN` for public repositories. Private repositories and
authenticated GitHub API lookups still require GitHub credentials. Set a token
for reliable WHY extraction because anonymous GitHub API quotas are limited.

### Reusable workflow

Use the reusable workflow when several repositories should share the same
changelog job. The calling job still declares the token permissions it wants to
hand over.

```yaml
jobs:
  changelog:
    uses: necoz-oss/changelog-bot/.github/workflows/changelog.yaml@main
    permissions:
      contents: write
      pull-requests: write
    with:
      changelog_path: CHANGELOG.md
      # config_path: .github/changelog-bot.json
      base_branch: main
      provider: openai
      release_tag: ${{ github.event.release.tag_name }}
      release_name: ${{ github.event.release.tag_name }}
      # release_body: '...'
      # language: ja
      # instructions_file: .github/changelog-instructions.md
      # heading_link_style: inline
      # full_changelog: 'false'
      # npm_version: 0.5.x
      # minimum_package_age_days: '2'
      # dry_run: 'true'
      # dry_run_json_report: 'true'
      # fail_on_llm_error: 'true'
      # require_provider: 'true'
      # no_ai: 'true'
      # why: 'true'
      # why_engine: jev
      # why_label: Reason
    secrets:
      REPO_TOKEN: ${{ secrets.GITHUB_TOKEN }}
      OPENAI_API_KEY: ${{ secrets.OPENAI_API_KEY }}
      # ANTHROPIC_API_KEY: ${{ secrets.ANTHROPIC_API_KEY }}
      # GEMINI_API_KEY: ${{ secrets.GEMINI_API_KEY }}
      # TYPESAFE_API_KEY: ${{ secrets.TYPESAFE_API_KEY }}
```

### Public contract: CLI, Action, reusable workflow, and config

Boolean action and reusable workflow inputs are strings: use `'true'` or
`'false'`. Omitted CLI-backed inputs keep CLI/config-file defaults. Explicit
action values are forwarded as CLI flags and override config-file values. During
the v1.x series, option/input/config names, value types, defaults, and
precedence are treated as the public compatibility contract.

| Purpose                 | CLI flag                                             | Action input               | Reusable workflow input    | Config key / default                                        |
| ----------------------- | ---------------------------------------------------- | -------------------------- | -------------------------- | ----------------------------------------------------------- |
| Config file             | `--config`                                           | `config-path`              | `config_path`              | auto-loads `changelog-bot.config.json` when present         |
| Repository path         | `--repo-path`                                        | none                       | none                       | `repoPath`, default `.`; actions run from the checkout root |
| Changelog path          | `--changelog-path`                                   | `changelog-path`           | `changelog_path`           | `changelogPath`, default `CHANGELOG.md`                     |
| PR base branch          | `--base-branch`                                      | `base-branch`              | `base_branch`              | `baseBranch`, default `main`                                |
| Provider                | `--provider`                                         | `provider`                 | `provider`                 | `provider`, default `openai`                                |
| Release ref             | `--release-tag`                                      | `release-tag`              | `release_tag`              | `releaseTag`, default latest tag or `HEAD`                  |
| Version label           | `--release-name`                                     | `release-name`             | `release_name`             | `releaseName`, derived from release ref                     |
| Release notes body      | `--release-body`                                     | `release-body`             | `release_body`             | `releaseBody`, default empty                                |
| Output language         | `--language`                                         | `language`                 | `language`                 | `language`, default `en`                                    |
| Changelog audience      | `--audience`                                         | `audience`                 | `audience`                 | `audience`, default `all`; accepts `all` or `user`          |
| Extra instructions      | `--instructions`                                     | `instructions`             | `instructions`             | `instructions`, unset                                       |
| Instructions file       | `--instructions-file`                                | `instructions-file`        | `instructions_file`        | `instructionsFile`, unset                                   |
| Output destination      | `--output`                                           | `output`                   | `output`                   | `output`, default `pull-request`                            |
| Version heading links   | `--heading-link-style`                               | `heading-link-style`       | `heading_link_style`       | `headingLinkStyle`, default `reference`                     |
| Full Changelog line     | `--full-changelog` / `--no-full-changelog`           | `full-changelog`           | `full_changelog`           | `fullChangelog`, default `true`                             |
| Changelog drift check   | `--check` / `--no-check`                             | `check`                    | `check`                    | `check`, default `false`                                    |
| Preview only            | `--dry-run` / `--no-dry-run`                         | `dry-run`                  | `dry_run`                  | `dryRun`, default `false`                                   |
| JSON dry-run report     | `--dry-run-json-report` / `--no-dry-run-json-report` | `dry-run-json-report`      | `dry_run_json_report`      | `dryRunJsonReport`, default `false`                         |
| Fail on provider errors | `--fail-on-llm-error` / `--no-fail-on-llm-error`     | `fail-on-llm-error`        | `fail_on_llm_error`        | `failOnLlmError`, default `false`                           |
| Require provider key    | `--require-provider` / `--no-require-provider`       | `require-provider`         | `require_provider`         | `requireProvider`, default `false`                          |
| Deterministic mode      | `--no-ai` / `--ai`                                   | `no-ai`                    | `no_ai`                    | `noAi`, default `false`                                     |
| WHY extraction          | `--why` / `--no-why`                                 | `why`                      | `why`                      | `why`, default `false`                                      |
| WHY engine              | `--why-engine`                                       | `why-engine`               | `why_engine`               | `whyEngine`, default `llm`; experimental `jev`              |
| WHY PR limit            | `--why-max-prs`                                      | `why-max-prs`              | `why_max_prs`              | `whyMaxPrs`, default `30`                                   |
| WHY chars per PR        | `--why-max-chars-per-pr`                             | `why-max-chars-per-pr`     | `why_max_chars_per_pr`     | `whyMaxCharsPerPr`, default `800`                           |
| WHY confidence          | `--why-confidence`                                   | `why-confidence`           | `why_confidence`           | `whyConfidence`, default `medium`                           |
| WHY label               | `--why-label`                                        | `why-label`                | `why_label`                | `whyLabel`, default `Why`                                   |
| CLI package version     | none                                                 | `npm-version`              | `npm_version`              | Action-only, default `latest`                               |
| Package age guard       | none                                                 | `minimum-package-age-days` | `minimum_package_age_days` | Action-only, default `0`                                    |

Outputs:

| Output          | Description                                                                                                                             |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `release-notes` | The generated release section as Markdown, multi-line content preserved. Set only when the `output` input is `stdout`; empty otherwise. |

```yaml
- uses: necoz-oss/changelog-bot@v0
  id: changelog
  with:
    release-tag: HEAD
    release-name: 1.2.0
    output: stdout
- name: Use the release notes
  env:
    RELEASE_NOTES: ${{ steps.changelog.outputs.release-notes }}
  run: printf '%s\n' "$RELEASE_NOTES"
```

The default `pull-request` destination is unchanged and sets no output. An
`output: stdout` set only in the config file is not detected by the Action, so
pass `output: stdout` as an input to receive `release-notes`.

### Package install guard

The action installs `@nyaomaru/changelog-bot` with `pnpm dlx`. By default,
`minimum-package-age-days` is `0`, which disables pnpm's `minimumReleaseAge`
guard. Most projects can leave that alone; set it to a positive integer, such as
`'2'`, when you want CI to wait before installing a newly published package
version. The action forwards the value through pnpm's runtime config flag,
`--config.minimum-release-age=...`.

If you run the CLI directly with `npx`, this action-level guard does not apply.
Use `pnpm dlx` with `minimumReleaseAge`, or pin an exact version yourself if you
want the same protection.

### Authentication and permissions

For non-dry-run PR creation, give changelog-bot a token that can push a branch
and open a PR. The default `GITHUB_TOKEN` works well for most repositories; a
PAT or GitHub App is useful when you want a branded bot identity or extra scope
control. If both `GITHUB_TOKEN` and App credentials are present, `GITHUB_TOKEN`
wins.

Minimum workflow permissions:

- `contents: write` to commit and push the changelog branch.
- `pull-requests: write` to open the PR.
- `issues: write` is optional for labels. Without it, the PR is still created and changelog-bot prints a warning.

Reusable workflow note: the shared workflow keeps its internal `GITHUB_TOKEN`
scope to `contents` and `pull-requests`. If labels are important there, pass a
PAT or GitHub App token with Issues write access as `REPO_TOKEN`.

Fine-grained PATs and GitHub Apps need repository Contents and Pull requests
read/write access. Add Issues read/write only when labels should be applied.
Metadata read is included by GitHub Apps.

Outside GitHub Actions, the CLI reads the repository from the `origin` remote
when `REPO_FULL_NAME` and `GITHUB_REPOSITORY` are unset; see
[Repository identity](#repository-identity). The composite action sets
`REPO_FULL_NAME` from `github.repository`.

### GitHub App authentication

Use a GitHub App when PRs should be authored by the App account and scoped to
least privilege. Keep `GITHUB_TOKEN` off the same step if you want the App path
to be used.

```yaml
name: Update Changelog (App Auth)

on:
  release:
    types: [published]

jobs:
  changelog:
    runs-on: ubuntu-latest
    permissions:
      contents: write # to push branch
      pull-requests: write # to open PR
      # issues: write # optional, applies labels
    steps:
      - uses: actions/checkout@v4
        with: { fetch-depth: 0 }

      - uses: necoz-oss/changelog-bot@v0
        with:
          changelog-path: CHANGELOG.md
          base-branch: main
          provider: openai
          release-tag: ${{ github.event.release.tag_name }}
          release-name: ${{ github.event.release.tag_name }}
        env:
          CHANGELOG_BOT_APP_ID: ${{ secrets.CHANGELOG_BOT_APP_ID }}
          CHANGELOG_BOT_APP_PRIVATE_KEY: ${{ secrets.CHANGELOG_BOT_APP_PRIVATE_KEY }}
          # CHANGELOG_BOT_APP_INSTALLATION_ID: ${{ secrets.CHANGELOG_BOT_APP_INSTALLATION_ID }}
          # CHANGELOG_BOT_API_BASE: https://ghe.example.com/api/v3
          # OPENAI_API_KEY: ${{ secrets.OPENAI_API_KEY }}
```

For the reusable workflow, pass the same App secrets instead of `REPO_TOKEN`:

```yaml
secrets:
  CHANGELOG_BOT_APP_ID: ${{ secrets.CHANGELOG_BOT_APP_ID }}
  CHANGELOG_BOT_APP_PRIVATE_KEY: ${{ secrets.CHANGELOG_BOT_APP_PRIVATE_KEY }}
  OPENAI_API_KEY: ${{ secrets.OPENAI_API_KEY }}
```

Notes

- Paste the App private key into a repository/organization secret as a multiline PEM; secrets preserve newlines.
- Single-line secrets with escaped `\n` are also accepted.
- `CHANGELOG_BOT_APP_INSTALLATION_ID` is optional; changelog-bot auto-detects it from the repository.
- `CHANGELOG_BOT_API_BASE` can point to a GHES REST API base, such as `https://ghe.example.com/api/v3`.
- Installation tokens are minted per run and expire in about 1 hour, so there is no long-lived token to rotate.

## Troubleshooting

- `Resource not accessible by integration`: add `contents: write` and `pull-requests: write` to the job. For reusable workflows, add them on the calling job.
- Label warning: the PR was created, but labels were skipped. Add `issues: write` for direct Action/CLI runs, or pass a PAT/GitHub App token with Issues write access to the reusable workflow.
- `GitHub authentication is required to create PR`: non-dry-run mode needs `GITHUB_TOKEN`, a PAT, or GitHub App credentials. Dry-run mode does not create a PR.
- `REPO_FULL_NAME or GITHUB_REPOSITORY is required (owner/repo)`: outside GitHub Actions the CLI reads `owner/repo` from the `origin` remote of `--repo-path`, and the rest of the message says why it could not (not a Git repository, no `origin`, a host that is not the configured GitHub, a URL that is not `OWNER/REPO`, or `origin` URLs for different repositories). Set `REPO_FULL_NAME` as shown in [Repository identity](#repository-identity).
- GitHub App JWT or private key errors: use `CHANGELOG_BOT_APP_ID` and `CHANGELOG_BOT_APP_PRIVATE_KEY`, keep the PEM unencrypted, and preserve newlines or use escaped `\n`.
- Missing release notes or PR titles: use `actions/checkout` with `fetch-depth: 0`, pass `release-body`, and provide GitHub auth for private repositories.
- AI key missing: the CLI falls back by default. Set the matching provider key, use `require-provider: 'true'` to fail instead, or use `no-ai: 'true'` intentionally.
- Provider API/schema failure: keep fallback behavior, or set `fail-on-llm-error: 'true'` when a deterministic failure is better than heuristic output.
- WHY notes are missing: expected when `why` is not enabled, `no-ai` is enabled, no provider key is available, a private PR cannot be read without GitHub credentials, the PR is automatic maintenance, or the PR description does not clearly state a trusted reason.
- Package version is unexpectedly blocked: check `minimum-package-age-days`. The default is `0`; positive values enable the pnpm package age guard.
- No PR appears in dry-run: expected. Dry-run prints the proposed changelog and diagnostics only.
- Duplicate version heading: the changelog already contains that release. Use a different `release-name` or edit the existing section intentionally.
- Push or PR targets the wrong branch: set `base-branch` / `base_branch` to the branch that should receive the changelog PR.

### Empty or filtered changelog

`No changes found in release range (v1.2.3)` in a dry run, or `No changes found for release v1.2.3; skipping PR creation.` when publishing, means the range had no changes to render. If no commits appear in the range, check that `release-tag` and the previous release tag resolve to the range you expect. In GitHub Actions, use `actions/checkout` with `fetch-depth: 0` so tags and older commits are present.

If the range does contain commits, the audience can be the reason. `--audience user` drops maintenance categories such as Docs, Test, Chore, and Reverted. When that removes every change, the message names the audience and counts what it left out:

```text
No user-facing changes found in release range (v2.0.3): 2 changes were left out by --audience user
```

Outside a dry run, the scope becomes `for release vX.Y.Z` and the message ends with `; skipping PR creation.`, `; skipping file update.`, or `; nothing to output.` depending on `--output`.

Compare both audiences with `--dry-run`:

```sh
pnpm dlx @nyaomaru/changelog-bot \
  --release-tag HEAD \
  --release-name 0.1.0-dev \
  --audience user \
  --dry-run

pnpm dlx @nyaomaru/changelog-bot \
  --release-tag HEAD \
  --release-name 0.1.0-dev \
  --audience all \
  --dry-run
```

`--audience all` shows the categories that `user` filtered out. It does not fix a misclassification; that defect is tracked in [#419](https://github.com/necoz-oss/changelog-bot/issues/419). See [Choose a Changelog audience](#choose-a-changelog-audience) for the category table.

## Local development setup

If you're contributing to `changelog-bot`, the repo ships a `mise.toml` to pin tool versions and expose handy tasks.

### Mise (toolchain & tasks)

- Tools: Node `24.22.1`; pnpm `11.22.0` is pinned through Corepack and `packageManager`.
- Tasks: `lint`, `build`, `test`, `test_unit`, `test_performance`, `qa`.

Builds use the TypeScript 7 native compiler. TypeScript 6 remains installed
through the official compatibility package for tools that still require the
compiler API, including `typescript-eslint`, `ts-jest`, and `ts-node`.

```sh
# Install tool versions declared in mise.toml
mise install
# Install dependencies
mise dev_install

# Run common tasks
mise build         # same as: pnpm build
mise lint          # same as: pnpm lint
mise test          # same as: pnpm test
mise qa            # runs lint, test, build in sequence
```

### Manual setup

```sh
pnpm install
pnpm run build

# Configure environment variables (OpenAI / Anthropic API keys, GitHub token, etc.)
# by copying `.env.example` to `.env` and filling the required values.
cp .env.example .env

# Optional: run via npx after publishing
npx @nyaomaru/changelog-bot --help
```

## Notes & FAQ

- ❓ _Do I need AI keys?_ → No. The CLI gracefully falls back to heuristic mode.
- 🔑 _Is GITHUB_TOKEN required?_ → Only when creating PRs (non-dry-run).
- 🧩 _What if my tag already exists?_ → If the regenerated section is equivalent it is kept; otherwise the run stops with a conflict and leaves the changelog unchanged.
- 🔗 _Compare links?_ → Automatically ensured and updated for every release.

**Compatibility Policy**

- During `v0`, breaking changes may occur as we stabilize flags and output. We avoid breaks when possible and document changes in the changelog.
- The CLI supports only patched Node.js release lines: `^22.23.4`,
  `^24.22.1`, and `^26.12.1`. Node.js 20 and earlier are unsupported. The
  bundled composite action installs Node.js `24.22.1` before running the CLI.
  The repository's CI currently tests on the pinned Node.js 24 toolchain on
  Ubuntu; the reusable workflow also runs on `ubuntu-latest`. Other supported
  Node lines and operating systems are not covered by that CI matrix.
- To pin versions:
  - Action: use a major tag (`uses: necoz-oss/changelog-bot@v0`) or a specific ref (e.g., `@v0.1.2`).
  - Action + CLI pin: set `npm-version` input (e.g., `npm-version: 0.1.2`). Set `minimum-package-age-days` to a positive value when you want pnpm to block newly published package versions.
  - npx: `npx @nyaomaru/changelog-bot@0.1.2 ...`.
- From `v1` onward, we follow SemVer: no breaking changes without a major version bump.

The v1 stable surface is the CLI options and defaults, config keys and JSON
schema, environment variables, Action and reusable workflow inputs, Action
output, exit codes, and stream behavior described above. Explicit CLI values
override config file values; omitted values use the config and then defaults.
The default config file is optional, but an explicitly named missing file and
unknown config keys are errors. Boolean CLI options accept their `--no-` form;
`--no-ai` selects deterministic mode and `--ai` reverses it. Action boolean
inputs use the strings `true` and `false`; an omitted input leaves the config
value intact. Other strings are currently ignored, so callers should not rely
on them for validation.

The exact generated prose, ordering of nondeterministic provider responses,
diagnostic wording, internal modules and types (including `ReleaseDraft` and
`ReleaseResult`) are not a public SDK or compatibility guarantees. The `jev`
WHY engine, its TypeSafe integration and confidence thresholds are experimental
and may change within v1. There are currently no deprecated CLI options.
New optional options can be added in minor releases; incompatible changes to
stable surfaces require a major release. Consumers migrating from v0 should
review release notes, pin both the Action ref and `npm-version`, check any
config against the schema shipped with that version, and run `--check` or a
dry run before upgrading CI.

Before publishing v1, the release process must establish and test a floating
`v1` tag that moves only for v1 releases, make the v1 reusable workflow call
the v1 Action, and ensure its default npm version cannot select a later major.
Today the workflow calls `@v0`, the tag automation moves only `v0`, and the
Action's `latest` npm default can cross major versions. A pinned Action ref
alone therefore does not pin the CLI; set `npm-version` explicitly. The `v0`
tag remains on the last eligible v0 release when v1 is published.

<p align="center">
    <img src="https://raw.githubusercontent.com/necoz-oss/changelog-bot/main/public/ChangelogBot_text.png" width="600px" align="center" alt="changelog-bot text" />
</p>
