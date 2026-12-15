# Real-repository evaluation baseline

Issue: [#406](https://github.com/necoz-oss/changelog-bot/issues/406)  
Tracker: [#409](https://github.com/necoz-oss/changelog-bot/issues/409)  
Measured on: 2026-12-15  
CLI package version under test: `0.14.0` (workspace `main` tip at measurement time)  
Command:

```sh
pnpm build
pnpm eval:real-repo -- --determinism-runs 2
```

Environment:

- OS: Linux (WSL2)
- Node: toolchain from `mise.toml` / local Node 26 used for the measurement host
- AI: disabled (`--no-ai`)
- Network: required for first-time clones of `effessdev/reptclip` and `nyaomaru/dsa-view-view`
- Auth: no LLM keys; GitHub API optional because release notes are pinned in fixtures

## Summary

| Metric                                     |     Value |
| ------------------------------------------ | --------: |
| Cases                                      |         4 |
| PASS                                       |         3 |
| FAIL                                       |         1 |
| NOT_EVALUATED (cases)                      |         0 |
| Zero-tolerance failures                    |         1 |
| Semantic classification correct/evaluated  |      9/11 |
| Semantic classification incorrect          |         2 |
| Determinism (identical Markdown on re-run) | 4/4 cases |

Exit code: `1` (zero-tolerance failure present)

Exit-code policy (updated in PR #476 follow-up):

- `0` only when every case is evaluated and zero-tolerance + determinism checks are clean
- `1` on zero-tolerance failures (this baseline) or checked determinism mismatches
- `2` when any case is `NOT_EVALUATED` (including mixed PASS / NOT_EVALUATED)
- `3` only with `--exploratory` when evidence is incomplete (not release-gate success)

Determinism: `--determinism-runs N` executes exactly N runs per audience; this baseline used `N=2` (`runsExecuted: 2`, matched). `N=1` remains `NOT_CHECKED`.

## Case results

### `changelog-bot-v0.9.1` — PASS

- Inputs: `v0.9.0` (`7cbd36c…`) → `v0.9.1` (`770f545…`), pinned release body
- `--audience all`: Fixed/Docs/Chore with PR links `#247`, `#245`, `#248`
- `--audience user`: keeps `#247` (classified Fixed); filters docs/chore
- Zero-tolerance: PASS
- Semantic: 2/2 maintenance expectations correct
- Determinism: PASS

### `changelog-bot-v0.11.1` — PASS

- Inputs: `v0.11.0` (`8e6a336…`) → `v0.11.1` (`feae088…`), pinned release body
- `--audience all`: docs/chore entries preserved with intro prose
- `--audience user`: no bullet entries remain (maintenance filtered); version heading retained
- Zero-tolerance: PASS
- Semantic: 3/3 maintenance expectations correct
- Determinism: PASS

### `dsa-view-view-v1.4.0` — PASS

- Inputs: `v1.3.0` (`13cd677…`) → `v1.4.0` (`b1a2b1f…`), pinned release body
- Curated subset only (not exhaustive over the large range)
- `--audience all`: curated PRs `#99`, `#127`, `#92` present with source links
- `--audience user`: `#99` and `#127` survive; Dependabot `#92` filtered
- Zero-tolerance: PASS for curated checks
- Semantic: 3/3 correct on curated expectations
- Determinism: PASS
- Limitation: exhaustive missing-change recall across the full range is NOT_EVALUATED by fixture contract

### `reptclip-v2.0.3` — FAIL (zero-tolerance)

- Inputs: `v2.0.2` (`56445ff…`) → `v2.0.3` (`ceeab97…`)
- Related: [#419](https://github.com/necoz-oss/changelog-bot/issues/419)
- Evidence: commits `cc77c1b` and `cefba8f` change webview/UI messaging; verified via public file lists
- `--audience all`: all three commits appear under **Chore**
- `--audience user`: `Release outcome: no-changes` (3 changes filtered)
- Zero-tolerance: FAIL — missing release-blocking user-visible changes under `--audience user`
- Semantic: 1/3 correct (version bump as maintenance); 2 incorrect (UI commits classified Chore instead of user-visible)
- Determinism: PASS
- Source links: NOT_EVALUATED (commit-backed case; no required PR links)

## Proposed v1 release gates (from this baseline)

Zero-tolerance (must be green on the curated suite, or explicitly waived with rationale):

1. No missing curated `impact: release-blocking` changes
2. No invalid/missing required source links
3. No duplicate release entries
4. No incorrect release version heading
5. No broken Markdown structure that materially affects published output

Semantic classification:

- Report accuracy; do not require 100%
- Current baseline: **9/11 (81.8%)** on evaluated classification expectations
- Known gap: Issue #419 deterministic false negatives for short imperative UI subjects

This baseline does **not** claim the v1 release gate has passed.

## Reproducibility limitations

- GitHub API rate limits can degrade live metadata enrichment; pinned `--release-body` fixtures keep release-note-driven cases stable.
- `clone-required` cases need network on first run; clones cache under `evaluations/real-repo/.cache/` (gitignored).
- Blobless clones may need a deepen step so `merge-base(previous, release)` exists for compare-link generation.
- Historical release notes for changelog-bot v0.9.1 still link PRs under `nyaomaru/changelog-bot`; compare links use `necoz-oss/changelog-bot` via `REPO_FULL_NAME`.
- dsa-view-view expectations are a curated subset; full-range completeness remains NOT_EVALUATED.
- Action/reusable-workflow smoke paths from Issue #406 are not covered by this milestone.

## Artifacts

Machine-readable reports from local runs are written to `evaluations/reports/real-repo-eval-*.{json,md}` (gitignored). Re-run `pnpm eval:real-repo` to regenerate them.
