# T10 — Plan: check published versions against signed release tags

Spec: [`docs/specs/T10-published-versions-check.md`](../specs/T10-published-versions-check.md)

## Slices

| Slice | ACs | Areas | Path | Budget | Depends on |
|---|---|---|---|---|---|
| S1 — Check script, pinned exceptions, attack tests | AC-1, AC-2, AC-3, AC-4, AC-5, AC-6, AC-7, AC-8, AC-9 | `scripts/check-published-versions.mjs`, `scripts/published-versions.json`, `scripts/test/check-published-versions*`, `docs/specs/T10-*`, `docs/plans/T10-*`, `docs/DECISIONS/0012-*`, `docs/DECISIONS/README.md`, `docs/quality/security-checklist.md` | deep | 350 | the `paths.deep` globs below |
| S2 — Scheduled workflow and runbook | AC-10, AC-11, AC-12 | `.github/workflows/published-versions.yml`, `scripts/test/published-versions-workflow*`, `GOVERNANCE.md`, `docs/security/threat-model.md` | deep | 120 | S1 merged; AC-12 after the merge |

## Notes per slice

**S1.** Carries the spec, this plan, ADR 0012, and the checklist change into `main`. The
script exports a check function that takes its sources (registry, GitHub API, git
directory) as parameters, so the tests run offline: they build throwaway repositories
with SSH-signed tags (as `verify-release-tag.test.ts` does) and hand in recorded
registry and API responses; no test opens a port or reaches the network. The tag check
runs `scripts/verify-release-tag.sh` unchanged against a detached checkout of the tagged
commit in a temporary directory. The recorded data of `0.0.2` (package document,
attestation, run attempt, review history) is a test fixture for AC-1. The CLI entry wires
`fetch`, the environment token, and the job summary. No dependency is added; the test
joins the existing `vitest run --dir scripts`.

**S2.** Adds the workflow and its invariant test, read with the YAML parser as
`release-workflow.test.ts` does, and rewrites the runbook parts of `GOVERNANCE.md` and the
residual risk in the threat model. Pins for `actions/checkout` and `actions/setup-node`
are the ones `release.yml` uses. AC-11 is checked by Simon in review; AC-12 is a
maintainer's dispatch run after the merge (also confirm who receives the failure mail of
scheduled runs).

## Adapter

`paths.deep` in `.claude/workflow.json` covers the existing release files but not the
new ones. Proposed for Simon before S1 starts:
`scripts/check-published-versions.*`, `scripts/published-versions.json`,
`scripts/test/check-published-versions*`, `scripts/test/published-versions-workflow*`,
`.github/workflows/published-versions.yml`.

## Order and parallelism

S2 runs the script of S1, so the slices run one after the other. Both touch the release
trust boundary and run on the deep path with the security reviewer.

## Decisions before delivery

None open. Decisions 1–4 of the spec are Simon's (2026-12-02) and recorded in ADR 0012,
which lands with S1 and needs the approval of all maintainers in that pull request
(ADR 0010).
