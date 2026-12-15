# Real-repository changelog evaluation

This directory is the Issue [#406](https://github.com/necoz-oss/changelog-bot/issues/406) Phase-1 baseline for measuring changelog correctness against pinned public repository history.

It is intentionally small. It does **not** claim to finish the full v1 accuracy program tracked in [#409](https://github.com/necoz-oss/changelog-bot/issues/409).

## What this measures

| Metric                                | Kind                    | Notes                                                       |
| ------------------------------------- | ----------------------- | ----------------------------------------------------------- |
| Missing expected changes              | Deterministic / curated | Only curated fixture expectations are scored                |
| Missing release-blocking changes      | Zero-tolerance          | Subset of missing changes marked `impact: release-blocking` |
| Duplicate entries                     | Zero-tolerance          | Same PR or identical section+title repeats                  |
| Incorrect source links                | Zero-tolerance          | Required PR Markdown links missing or malformed             |
| Incorrect release version             | Zero-tolerance          | Version H2 label mismatch                                   |
| Broken Markdown structure             | Zero-tolerance          | Missing heading, duplicate version heading, unclosed fence  |
| Audience-filtering false negatives    | Deterministic           | Required user-visible changes dropped by `--audience user`  |
| Audience-filtering false positives    | Deterministic           | Maintenance changes that should be filtered still appear    |
| Compare link refs                     | Deterministic           | `owner/repo` + previous/release refs                        |
| Incorrect user-visible classification | Semantic                | Coarse family accuracy only; not a 100% gate                |

Statuses are exactly: `PASS`, `FAIL`, or `NOT_EVALUATED`. Incomplete or unavailable measurements are never reported as `PASS`.

## Fixture contract

Each `cases/*.json` file pins:

- `repository`
- immutable `previousSha` / `releaseSha`
- release tag + release name
- optional pinned `releaseBodyFile` (preferred for reproducibility under GitHub API rate limits)
- evidence-backed expected changes (from inspected commits/PRs/files, not from generated changelog prose)
- audience expectations for `--audience all` and `--audience user`
- semantic classification expectations kept separate from zero-tolerance gates

Repo access modes:

- `local-workspace`: use the changelog-bot checkout under test
- `clone-required`: shallow clone into `evaluations/real-repo/.cache/` (gitignored)

## Running

```sh
pnpm build
pnpm eval:real-repo
# or
mise run eval_real_repo
```

Useful flags:

```sh
pnpm eval:real-repo -- --case changelog-bot-v0.9.1
pnpm eval:real-repo -- --case reptclip-v2.0.3 --determinism-runs 3
pnpm eval:real-repo -- --skip-clone   # local-workspace cases only
pnpm eval:real-repo -- --no-persist
pnpm eval:real-repo -- --exploratory  # incomplete evidence exits 3, not release-gate success
```

`--determinism-runs N` executes exactly N dry-runs per audience. Comparison requires `N >= 2`; `N=1` is explicitly `NOT_CHECKED` (not a determinism pass). Reports include `runsExecuted` and never claim more executions than occurred. A checked Markdown mismatch is a release-gate failure (`exit 1`), even when every other metric passes.

### Exit codes (release-gate mode)

| Code | Meaning                                                                               |
| ---- | ------------------------------------------------------------------------------------- |
| `0`  | Release-gate success: every case evaluated, no zero-tolerance or determinism failures |
| `1`  | Zero-tolerance correctness failure, or checked determinism mismatch                   |
| `2`  | Incomplete evidence (`NOT_EVALUATED` present, including mixed PASS / NOT_EVALUATED)   |
| `3`  | `--exploratory` run with incomplete evidence (explicitly not release-gate success)    |

Environment:

- Node from `mise.toml` / package engines
- Built CLI at `dist/cli.js`
- Network required for `clone-required` cases unless a cache already exists
- `GITHUB_TOKEN` optional; pinned `--release-body` fixtures avoid depending on live release-note fetches
- No LLM keys required (`--no-ai`)

## Release-gate proposal (baseline)

Zero-tolerance before calling a changelog-bot release “correct enough”:

1. No missing curated change marked `impact: release-blocking`
2. No invalid/missing required source links
3. No duplicate release entries
4. No incorrect release version heading
5. No broken Markdown structure that materially affects published output

Semantic classification:

- Measure coarse family accuracy (`user_visible` vs `maintenance`)
- Record observed failures (for example Issue [#419](https://github.com/necoz-oss/changelog-bot/issues/419))
- Do **not** require 100% semantic accuracy for the v1 go/no-go decision

## Current cases

| Case                    | Repository                | Access | Purpose                                           |
| ----------------------- | ------------------------- | ------ | ------------------------------------------------- |
| `changelog-bot-v0.9.1`  | `necoz-oss/changelog-bot` | local  | Compact mixed fix/docs/chore release              |
| `changelog-bot-v0.11.1` | `necoz-oss/changelog-bot` | local  | Intro prose + maintenance-only user filtering     |
| `reptclip-v2.0.3`       | `effessdev/reptclip`      | clone  | Issue #419 user-audience false-negative candidate |
| `dsa-view-view-v1.4.0`  | `nyaomaru/dsa-view-view`  | clone  | Curated external mixed feature/deps subset        |

See `BASELINE.md` for measured results and reproducibility limitations.

## Out of scope for this milestone

- Changing classification / WHY algorithms to improve scores
- Exhaustive snapshotting of large release ranges
- Action/reusable-workflow smoke orchestration
- Closing Issue #406
