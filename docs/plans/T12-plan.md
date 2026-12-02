# T12 — Plan: stage releases on npm for a maintainer's approval

Spec: [`docs/specs/T12-staged-publishing.md`](../specs/T12-staged-publishing.md)

## Slices

| Slice | ACs | Areas | Path | Budget | Depends on |
|---|---|---|---|---|---|
| S1 — Stage instead of publish, runbook, threat model | AC-1, AC-2, AC-3, AC-4, AC-5 | `.github/workflows/release.yml`, `scripts/test/release-workflow.test.ts`, `GOVERNANCE.md`, `docs/security/threat-model.md`, `docs/quality/security-checklist.md`, `docs/DECISIONS/0013-*`, `docs/DECISIONS/README.md`, `docs/specs/T12-*`, `docs/plans/T12-*` | deep | 250 | the `paths.deep` glob below, in the adapter before S1 starts |
| S2 — Version 0.0.3 for the staged test release | AC-8, AC-9 | `packages/warded/package.json`, `packages/warded/src/index.ts`, `packages/warded/test/index.test.ts`, `scripts/test/release-version.test.ts` | standard | 10 | S1 merged |

AC-6 (the trusted publisher setting) is a maintainer's step after S1's merge and must be
done before AC-7 starts. AC-7 (the release `0.0.3`) follows S2's merge and AC-6; its observations are added to the spec in a later
pull request, or lead to a revision of this plan.

## Notes per slice

**S1.** Carries the spec, this plan, ADR 0013, and the checklist change into `main`; the
ADR needs the approval of all maintainers in this pull request (ADR 0010). In
`release.yml`, only the publish job changes: the npm version check moves to 11.15.0, a
summary step before staging writes version, dist-tag, and the tarball's SHA-1 shasum
(computed with the runner's `sha1sum` from the tarball the tarball check accepted), and
`npm publish` becomes `npm stage publish` with the same arguments.
`release-workflow.test.ts` gets the new allowed npm lines and three attack tests: `npm
publish` in the publish job, a version threshold below 11.15.0, and a summary that takes
anything from npm's output or uses the tag outside `TAG`. The existing checks that find
the publish step by `npm publish` (the order tag check, tarball check, publish, and
`--ignore-scripts`) move to the staging step, and the order check becomes tag check,
tarball check, summary, staging; a missing staging step is a violation, not
a skipped check; mutations anchored on the step name follow the renamed step. Every other
existing test stays. The `GOVERNANCE.md` and threat model changes follow the spec's Approval on npm,
Documents, and residual risk; the release header comment in `release.yml` names staging.

**S2.** The version bump as in the release of `0.0.2`: `package.json` and `VERSION` to
`0.0.3`, the version tests and `release-version.test.ts` to `v0.0.3`. Nothing is released
from S2's tree before AC-6 is done, so the first release stages under the restricted
publisher.

## Adapter

`release.yml` is already in `paths.deep`, but its invariant test is not, although it is
the only automated guard for AC-1 to AC-4. Proposed for Simon, in the adapter before S1
starts: `scripts/test/release-workflow*`. S2 is a version bump and needs none.

## Budget

Budgets count production lines: `release.yml`, `GOVERNANCE.md`, and the threat model. The
spec, this plan, ADR 0013, the checklist, and the tests do not count.

## Order and parallelism

S2 builds on S1, so they run one after the other; the setting change (AC-6) sits between
S1's merge and the release (AC-7). S1 touches the
release trust boundary and runs deep with the security reviewer.

## Revisions

None. Spec review rounds 1 and 2 changed spec and plan before H1 (budget of S1 150 to
250; S2 depends on S1 only; the `paths.deep` glob for the invariant test).

## Decisions before delivery

None open. Decisions 1–5 of the spec are Simon's (2026-12-02, relayed) and recorded in ADR
0013, which lands with S1.
