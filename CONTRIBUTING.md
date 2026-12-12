# 😺 Contributing to changelog-bot

🎉 Thanks for considering contributing to `@nyaomaru/changelog-bot`!

We welcome improvements of all kinds: features, fixes, tests, docs, and refactors.

---

## 🛠 Setup

Using mise (recommended):

```sh
mise install         # installs Node 24.22.1 and pnpm 11.22.0
mise dev_install     # installs dependencies
```

Or manual:

```sh
pnpm install
```

Run the CLI locally (examples):

```sh
mise build
mise start --release-tag HEAD --release-name 0.1.0 --dry-run
# or iterate fast from TS
pnpm dev -- --release-tag HEAD --release-name 0.1.0 --dry-run
```

Run tests:

```sh
pnpm test
```

Note: AI keys are optional. Without them, the CLI generates a deterministic fallback and annotates the PR body with the reason. `GITHUB_TOKEN` is only required when actually creating a PR (not for `--dry-run`).

## 🙋 Claiming an issue

Some issues are already being worked on. Before you start, check who has it.

1. **Check the assignees.** If an issue is assigned, it is taken. Pick another one.
2. **Read the comments.** Someone may have offered to work on it without being assigned yet. If you find an offer, ask that person in the issue whether they are still working on it, and wait for their answer before you start. If they are still on it, pick another issue or offer to help with theirs.
3. **Ask for it.** Leave a short comment saying you would like to take it and what you plan to do. A maintainer assigns it to you.
4. **Wait for a confirmation** before starting. If nobody answers within a couple of days, comment again.
5. **Open a pull request** that links the issue, for example `Closes #123`.

An example request:

> I would like to take this one. I plan to add a "Claiming an issue" section to `CONTRIBUTING.md` covering the points in the description, and I will open a pull request for it.

If you are unsure whether an issue suits you, ask in the issue. If you start and cannot finish, leave a comment so the next person knows.

## Workflow

1. Fork this repository
2. Clone your fork

```sh
git clone https://github.com/YOUR_USERNAME/changelog-bot.git
cd changelog-bot
```

3. Create a feature branch

```sh
git checkout -b your-feature-name
```

## 🌱 Branch Naming

We don’t enforce strict rules, but prefer clear, kebab-case names:

- `feat/improve-compare-link-updates`
- `fix/section-normalize-edge-cases`
- `docs/update-readme`

Reserved pattern used by the tool for generated PRs: `chore/changelog-vX.Y.Z`.

## 💬 Commit Messages

Use Conventional Commits (friendly if you forget!):

```
<type>(<optional-scope>): brief description

Examples:
feat(provider): add structured output for OpenAI
fix(changelog): avoid duplicate compare link
```

Types include: `feat`, `fix`, `docs`, `refactor`, `test`, `chore`.

## 🚀 Pull Request Checklist

- Build passes: `pnpm build`
- Tests pass: `pnpm test`
- Coverage floors hold: `pnpm test:coverage` (CI runs this; see Coverage in DEVELOPER.md)
- Describe what changed and why; link issues (e.g., Closes #123)
- Add or update tests for changed behavior when possible
- Include a dry-run snippet or output showing the resulting `CHANGELOG.md` changes when applicable
- Do not edit `dist/` manually

## 📏 Style Guide

- TypeScript ESM, `strict` mode
- Indentation 2 spaces; follow existing style
- Naming: files kebab-case; Types/classes PascalCase; functions/vars lowerCamelCase; constants UPPER_SNAKE_CASE
- Prefer small, pure utilities in `src/utils/` to aid testing
- Add JSDoc to public exports; add short WHY comments for non-obvious logic
- Use the `@/` path alias for imports

## 🔧 Useful Commands

- `pnpm build` — compile TS (`tsc` + `tsc-alias`)
- `pnpm dev` — run CLI from TS (`ts-node-esm`)
- `pnpm start` — run compiled CLI (`node dist/cli.js`)
- `pnpm test` — run Jest tests
- `mise qa` — run lint + test + build (if lint is configured)

## 🧪 Testing Notes

- Tests live in `tests/**/*.test.ts` (Jest + ts-jest ESM)
- The alias `@/…` maps to `src/` (see `jest.config.cjs`)
- Cover normal paths and edge cases (empty inputs, unusual commit messages, escaping)

## 🔐 Environment

- `GITHUB_TOKEN` required only to create a PR (omit for `--dry-run`)
- `OPENAI_API_KEY` / `ANTHROPIC_API_KEY` are optional; without them the CLI uses a fallback and continues

## 🔒 Security

### GitHub Actions dependencies

Pin external actions and reusable workflows in executable workflows and composite
actions to full 40-character commit SHAs, including actions maintained by GitHub.
Resolve the release tag in the upstream repository and put the release version in
a comment on the same line as the pin. Check both the SHA and its version comment
when reviewing dependency updates.

Local `./` references resolve within the checked-out revision. The reusable
changelog workflow intentionally follows `necoz-oss/changelog-bot@v0` so it uses
the current release in its action major. The release-major contract is tracked in
[#420](https://github.com/necoz-oss/changelog-bot/issues/420). Public examples may
show the supported major tags.

The weekly GitHub Actions job in Dependabot updates SHA pins and release comments
in `.github/workflows/` and the root `action.yml`. It skips the changelog-bot
self-reference. Preserve that exception and SHA updates when consolidating the
dependency bots in [#459](https://github.com/necoz-oss/changelog-bot/issues/459).

### Reporting vulnerabilities

If you discover a security vulnerability, please do not open a public issue. Review our [Security Policy](SECURITY.md) for guidelines on reporting vulnerabilities privately.

Thanks again! If you have questions or ideas, open an Issue/PR — we’re friendly. 🚀
