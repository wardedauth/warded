# T12 — Plan: stage releases on npm for a maintainer's approval

Spec: [`docs/specs/T12-staged-publishing.md`](../specs/T12-staged-publishing.md)

## Slices

| Slice | ACs | Areas | Path | Budget | Depends on |
|---|---|---|---|---|---|
| S1 — Stage instead of publish, runbook, threat model | AC-1, AC-2, AC-3, AC-4, AC-5 | `.github/workflows/release.yml`, `scripts/test/release-workflow.test.ts`, `GOVERNANCE.md`, `docs/security/threat-model.md`, `docs/quality/security-checklist.md`, `docs/DECISIONS/0013-*`, `docs/DECISIONS/README.md`, `docs/specs/T12-*`, `docs/plans/T12-*` | deep | 250 | none |
| S2 — Version 0.0.3 for the staged test release | AC-8, AC-9 | `packages/warded/package.json`, `packages/warded/src/index.ts`, `packages/warded/test/index.test.ts`, `scripts/test/release-version.test.ts` | standard | 10 | S1 merged |
| S3 — Let other maintainers end an abandoned release | AC-10 | `GOVERNANCE.md`, `docs/quality/security-checklist.md`, `docs/DECISIONS/0014-*`, `docs/DECISIONS/README.md`, `docs/specs/T12-*`, `docs/plans/T12-*` | deep | 40 | S1 merged |
| S4 — Check the provenance in the Sigstore log, not on npm | AC-11 | `GOVERNANCE.md`, `docs/security/threat-model.md`, `docs/quality/security-checklist.md`, `docs/DECISIONS/0015-*`, `docs/DECISIONS/README.md`, `docs/specs/T12-*`, `docs/plans/T12-*` | deep | 40 | S3 merged, AC-7 done |

AC-6 (the trusted publisher setting) is a maintainer's step after S1's merge and must be
done before AC-7 starts. AC-7 (the release `0.0.3`) follows the merges of S2 and S3 and
AC-6; its observations are added to the spec in a later pull request, or lead to a
revision of this plan. AC-10 is checked in S3's pull request, which all maintainers
approve anyway, and is a precondition of AC-7 next to AC-6; AC-5 can be checked with it.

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

**S3.** Carries revision 1 of the spec, this plan, and ADR 0014 into `main`. Changing
`GOVERNANCE.md` is a significant change and needs the approval of all maintainers in this
pull request (ADR 0010, "Changes to this document"); ADR 0013 stays as it is, because an
accepted ADR is never rewritten, and ADR 0014 extends it. In `GOVERNANCE.md` (Releases),
"Start one release at a time", "Rejecting on npm", the monthly look, and the
removed-version exemption under "Checking published versions" change as the spec's section
"Ending an abandoned release" and its Documents require; checklist section 13 gets the
question for it. The threat model names no rule for abandoned releases and stays as it is.
Runbook text only: AC-10 is manual, and no test changes.

**S4.** Carries revision 2 of the spec, this plan, and ADR 0015 into `main`; like S3, it
changes `GOVERNANCE.md` and needs the approval of all maintainers in its pull request (ADR
0010), and ADR 0015 extends ADR 0013, which stays as it is, as does ADR 0014. In
`GOVERNANCE.md` (Releases), "Approving on npm" and "Rejecting on npm" change as the spec's
section Provenance and stage ID and its Documents require: the certificate bullet and the
stage ID clause of "Approving on npm"; in "Rejecting on npm" the CLI login for the record,
the stage ID and provenance in the record, the match through the attempt's log entry, and
what "cannot be read" means; and under "Checking published versions" the check of the log
entry after the approval, next to the starter's confirmation of the published-versions run
(not under "Approving on npm", so the abandoned-release incident rule does not ask for a
check that needs the approval). "Ending an abandoned release" and the monthly look refer to these rules and change
only where a word no longer fits. Checklist section 13 gets one question. The threat model
(section 3) names the Sigstore log and npm's log output as inputs and gains L5 and L6 as
remaining risk (amended with Simon's H1, 2026-12-03, relayed: "Ja, beide A"). Runbook
text only: AC-11 is manual, and no test changes.

## Adapter

`release.yml` is already in `paths.deep`. Its invariant test, the only automated guard for
AC-1 to AC-4, was not; Simon added `scripts/test/release-*.test.ts` to `paths.deep` on
2026-12-02, before S1 (it covers `release-workflow.test.ts` and `release-version.test.ts`).
S2 is a version bump and needs no glob. S3 changes only documents, none of them in
`paths.deep`; it runs deep by this plan, above the minimum the classification sets,
because it changes the release runbook at the trust boundary. Whether `GOVERNANCE.md` joins
`paths.deep`, so that later changes to the runbook run deep without a plan saying so, is
Simon's call (the adapter is his). `GOVERNANCE.md` is now in `paths.deep`, so S4 runs deep
by the classification.

## Budget

Budgets count production lines: `release.yml`, `GOVERNANCE.md`, and the threat model. The
spec, this plan, ADRs 0013 to 0015, the checklist, and the tests do not count.

## Order and parallelism

S2 builds on S1, so they run one after the other; the setting change (AC-6) sits between
S1's merge and the release (AC-7). S3 depends only on S1 and must be merged before AC-7
starts, so the first release through staging runs under the revised runbook. S1 and S3
touch the release trust boundary and run deep with the security reviewer. S4 follows the
test release (AC-7), whose observations it records, and runs deep with the security
reviewer, as S3 did; the next release starts only after S4's merge, so it runs under the
revised checks.

## Revisions

Spec review rounds 1 and 2 changed spec and plan before H1 (budget of S1 150 to 250; S2
depends on S1 only; the `paths.deep` glob for the invariant test).

- Revision 1 (2026-12-02, with revision 1 of the spec): new slice S3 (AC-10) for
  [issue #23](https://github.com/wardedauth/warded/issues/23): the other maintainers can
  end an abandoned release without its starter, ending a release also stops its waiting
  run, and the exemption from the incident rule needs every check to have passed. AC-7
  now also waits for S3. S1 and S2 are merged and unchanged.
- Revision 2 (2026-12-03, with revision 2 of the spec): new slice S4 (AC-11) for
  [issue #17](https://github.com/wardedauth/warded/issues/17). The test release showed
  that npm shows neither the stage ID nor the signing certificate before the approval, so
  the runbook reads the certificate from the Sigstore log entry the staging attempt names,
  checks that entry again after the approval, drops the stage ID check on npm, and says
  when a certificate cannot be read. The spec records AC-6 and AC-7. S1 to S3 are merged
  and unchanged. Amended the same day (Simon, relayed: "Ja, beide A"): S4 also changes the
  threat model (section 3), from the security review of its runbook change.

## Decisions before delivery

None open. Decisions 1–5 of the spec are Simon's (2026-12-02, relayed) and recorded in ADR
0013, which landed with S1. Decisions 6–10 are Simon's (2026-12-02, relayed) and recorded
in ADR 0014, which landed with S3. Decisions 11–14 are Simon's (2026-12-03, relayed) and
recorded in ADR 0015, which lands with S4.
