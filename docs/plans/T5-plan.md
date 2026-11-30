# T5 — Plan: release workflow

Spec: [`docs/specs/T5-release-workflow.md`](../specs/T5-release-workflow.md)

## Slices

| Slice | ACs | Areas | Path | Budget | Depends on |
|---|---|---|---|---|---|
| S1 — Release checks as tested scripts | AC-1, AC-2, AC-3, AC-4, AC-5, AC-6, AC-11 | `scripts/**`, `package.json`, `docs/specs/T5-*`, `docs/plans/T5-*`, `docs/quality/security-checklist.md` | deep | 250 | Simon's answers to Q2 (signature format) and Q6 (listing scope); the release scripts in `paths.deep` (below) |
| S2 — Release workflow, signers, and documents | AC-7, AC-8, AC-9, AC-10, AC-12, AC-13 | `.github/workflows/release.yml`, `.github/allowed_signers`, `.github/CODEOWNERS`, `GOVERNANCE.md`, `docs/security/threat-model.md` | deep | 300 | S1 merged; Simon's answers to Q1–Q5; AC-12 (ruleset per Q1, protected environment) done before the merge; AC-13 after it |

## Notes per slice

**S1.** Carries the specification, this plan, and the checklist change into `main`. Port
the two check scripts and their tests from the earlier draft and apply the changes the
spec lists: the scoped tarball name and manifest name, the strict archive form read with
Node.js built-ins or tools already on the runner (no new dependency: the publish job
installs nothing), git's prefix rule for signature headers, and the release-change
listing as a new script with its own attack tests. Wire the tests into the root `test`,
`typecheck`, and `lint` (the draft added `vitest run --dir scripts` and
`tsc -p scripts/tsconfig.json`). Nothing under `.github/` in this slice.

**S2.** Port `release.yml` and `.github/allowed_signers` from the draft, calling the
scripts from S1 (every job checks out `github.sha` and fetches the tag and `main` fresh,
so the tag check runs in each job, again after the approval); add `/scripts/` to `.github/CODEOWNERS`; rewrite the
release parts of `GOVERNANCE.md` and the threat model in the present tense (diagram,
trust assumptions, settings, invariants, approver runbook). Before the merge, check
against npm's documentation that trusted publishing works with "Require two-factor
authentication and disallow tokens", and that the pinned action SHAs are still current.
AC-12 is Simon's step before the merge, AC-13 after it.

## Adapter

`paths.deep` in `.claude/workflow.json` covers `release.yml` and `allowed_signers` but not
the release scripts or `.github/CODEOWNERS`. Proposed for Simon before S1 starts:
`scripts/verify-release-*`, `scripts/list-release-changes.*`, `scripts/test/verify-release-*`,
`scripts/test/list-release-changes*`, `.github/CODEOWNERS`.

## Order and parallelism

S2 builds on the scripts of S1, so the slices run one after the other. Each slice is
security-relevant and runs on the deep path with the security reviewer.

## Decisions before delivery

The open questions Q1–Q6 in the spec are class C. After Simon decides them, one ADR
records the release design (trigger, signers, approval, trusted publisher, listing).
