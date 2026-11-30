# T5 — Plan: release workflow

Spec: [`docs/specs/T5-release-workflow.md`](../specs/T5-release-workflow.md)

## Slices

| Slice | ACs | Areas | Path | Budget | Depends on |
|---|---|---|---|---|---|
| S1 — Release checks as tested scripts | AC-1, AC-2, AC-3, AC-4, AC-5, AC-6, AC-11 | `scripts/**`, `package.json` | deep | 250 | Simon's answers to Q2 (signature format) and Q6 (listing scope); carries the spec, this plan, and the checklist change into `main` |
| S2 — Release workflow, signers, and documents | AC-7, AC-8, AC-9, AC-10, AC-12 | `.github/workflows/release.yml`, `.github/allowed_signers`, `.github/CODEOWNERS`, `GOVERNANCE.md`, `docs/security/threat-model.md`, `CONTRIBUTING.md` | deep | 300 | S1 merged; Simon's answers to Q1–Q5; the branch ruleset per Q1 active before the merge |

## Notes per slice

**S1.** Port the two check scripts and their tests from the earlier draft and apply the
changes the spec lists: the scoped tarball name and manifest name, a tar reading that
sees every entry npm's parser sees, git's prefix rule for signature headers, and the
listing as a new script with its own attack test. Wire the tests into the root
`test`, `typecheck`, and `lint` (the draft added `vitest run --dir scripts` and
`tsc -p scripts/tsconfig.json`). No workflow file and nothing under `.github/` in this
slice. A new dependency is not expected; if the tar reading needs one, its reason goes
into the pull request.

**S2.** Port `release.yml` and `.github/allowed_signers` from the draft, calling the
scripts from S1; add `/scripts/` to `.github/CODEOWNERS`; rewrite the release parts of
`GOVERNANCE.md` and the threat model in the present tense (diagram, settings,
invariants, approver runbook). Before the merge, check against npm's documentation that
trusted publishing works with "Require two-factor authentication and disallow tokens",
and that the pinned action SHAs are still the current releases. AC-12 is Simon's step
after the merge.

## Order and parallelism

S2 builds on the scripts of S1, so the slices run one after the other. Each slice is
security-relevant and runs on the deep path with the security reviewer.

## Decisions before delivery

The open questions Q1–Q6 in the spec are class C. After Simon decides them, one ADR
records the release design (trigger, signers, approval, trusted publisher, listing).
